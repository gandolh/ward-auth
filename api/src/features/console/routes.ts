import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { lockoutKeyFor, reserveAttempt, type LockoutTarget, type TrustedProxies } from "../../auth/lockout.js";
import { requireConsoleSession, getConsoleSession } from "../../auth/console-guard.js";
import { sameOriginAsWard } from "../../auth/same-origin.js";
import {
  checkSuperuserCredentials,
  closeConsoleSession,
  consoleCookieSecure,
  consoleSessionClearCookie,
  consoleSessionSetCookie,
  CONSOLE_SESSION_IDLE_TIMEOUT_SECONDS,
  openConsoleSession,
  readConsoleCookies,
  type ConsoleSession,
} from "../../auth/superuser.js";
import { recordRepeatedAudit } from "../../audit.js";
import { recordAudit, SUPERUSER_LABEL } from "../../db/audit-log.js";
import { getDb } from "../../db/connection.js";
import { errorReply } from "../../lib/replies.js";

export interface ConsoleRoutesOptions {
  db?: Database.Database;
  trustedProxies?: TrustedProxies;
}

interface ConsoleSessionView {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  idleTimeoutSeconds: number;
}

function sessionView(session: ConsoleSession): ConsoleSessionView {
  return {
    id: session.id,
    createdAt: session.createdAt.toISOString(),
    lastSeenAt: session.lastSeenAt.toISOString(),
    idleExpiresAt: session.idleExpiresAt.toISOString(),
    absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
    idleTimeoutSeconds: CONSOLE_SESSION_IDLE_TIMEOUT_SECONDS,
  };
}

const loginBody = z.object({
  username: z.string(),
  password: z.string(),
});

function lockoutKey(request: FastifyRequest, trustedProxies: TrustedProxies): string {
  return lockoutKeyFor(request.socket.remoteAddress, request.headers["x-forwarded-for"], {
    trustedProxies,
    warn: (detail, message) => {
      request.log.warn(detail, message);
    },
  });
}

function consoleLockoutTarget(address: string): LockoutTarget {
  return { surface: "console", address };
}

function crossSite(reply: FastifyReply): FastifyReply {
  return reply.code(403).send({ error: "cross_site" });
}

const sessionViewReply = z.object({
  session: z.object({
    id: z.string(),
    createdAt: z.string(),
    lastSeenAt: z.string(),
    idleExpiresAt: z.string(),
    absoluteExpiresAt: z.string(),
    idleTimeoutSeconds: z.number(),
  }),
});

const loginSchema = { 200: sessionViewReply, 400: errorReply, 401: errorReply, 403: errorReply, 429: errorReply };
const logoutSchema = { 204: z.null(), 403: errorReply };
const sessionSchema = { 200: sessionViewReply, 401: errorReply };

export const consoleRoutes: FastifyPluginAsyncZod<ConsoleRoutesOptions> = async (app, options) => {
  const resolveDb = async (): Promise<Database.Database> => options.db ?? (await getDb());

  const trustedProxies = options.trustedProxies ?? (await import("../../config.js")).WARD_TRUSTED_PROXIES;

  app.addHook("onRequest", async (_request, reply) => {
    reply.header("cache-control", "no-store");
  });

  app.post("/console/login", { schema: { response: loginSchema } }, async (request, reply) => {
    if (!(await sameOriginAsWard(request))) return crossSite(reply);

    const db = await resolveDb();
    const ip = lockoutKey(request, trustedProxies);

    const lockout = reserveAttempt(consoleLockoutTarget(ip));
    if (!lockout.allowed) {
      recordRepeatedAudit(db, "console.login.locked-out", {
        actorKind: "system",
        actorLabel: "console-login",
        action: "console.login.failed",
        detail: { ip, reason: "locked-out" },
      });
      reply.header("retry-after", String(lockout.retryAfterSeconds));
      return reply.code(429).send({ error: "too many attempts" });
    }
    const { attempt } = lockout;

    try {
      const body = loginBody.safeParse(request.body);
      if (!body.success) {
        recordRepeatedAudit(db, "console.login.malformed", {
          actorKind: "system",
          actorLabel: "console-login",
          action: "console.login.failed",
          detail: { ip, reason: "malformed" },
        });
        return reply.code(400).send({ error: "username and password are required" });
      }

      const ok = await checkSuperuserCredentials(body.data.username, body.data.password);

      if (!ok) {
        attempt.fail();
        recordAudit(db, {
          actorKind: "system",
          actorLabel: "console-login",
          action: "console.login.failed",
          detail: { ip, reason: "credentials" },
        });
        return reply.code(401).send({ error: "invalid credentials" });
      }

      attempt.succeed();
      const { token, session } = openConsoleSession();

      recordAudit(db, {
        actorKind: "superuser",
        actorLabel: SUPERUSER_LABEL,
        action: "console.login",
        targetKind: "session",
        targetId: session.id,
        detail: { ip },
      });

      reply.header("set-cookie", consoleSessionSetCookie(token, { secure: await consoleCookieSecure() }));
      return reply.code(200).send({ session: sessionView(session) });
    } finally {
      attempt.release();
    }
  });

  app.post("/console/logout", { schema: { response: logoutSchema } }, async (request, reply) => {
    if (!(await sameOriginAsWard(request))) return crossSite(reply);

    for (const token of readConsoleCookies(request.headers.cookie)) {
      const closed = closeConsoleSession(token);
      if (closed === undefined) continue;
      recordAudit(await resolveDb(), {
        actorKind: "superuser",
        actorLabel: SUPERUSER_LABEL,
        action: "console.logout",
        targetKind: "session",
        targetId: closed.id,
        detail: { ip: lockoutKey(request, trustedProxies) },
      });
    }

    reply.header("set-cookie", consoleSessionClearCookie({ secure: await consoleCookieSecure() }));
    return reply.code(204).send(null);
  });

  app.get(
    "/console/session",
    { preHandler: requireConsoleSession, schema: { response: sessionSchema } },
    async (request, reply) => {
      const session = getConsoleSession(request);
      if (session === undefined) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      return reply.code(200).send({ session: sessionView(session) });
    },
  );
};
