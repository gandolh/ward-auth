import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { recordAudit } from "../../db/audit-log.js";
import { errorReply, lockedOutReply } from "../../lib/replies.js";
import { getDb } from "../../db/connection.js";
import { findUserBySubject, foldUsername, setPasswordHash, type UserRow } from "../../db/users.js";
import {
  newFamilyId,
  revokeAllForSubject,
  revokeAllForSubjectExceptFamily,
  listLiveTokensForSubject,
} from "../../db/refresh-tokens.js";
import { mintAccessToken } from "../../tokens/service.js";
import { liveAccessSession } from "../../auth/access-session.js";
import { sessionCookies, wardSecureCookies } from "../../auth/cookie.js";
import { lockoutKeyFor, reserveAttempt, type LockoutTarget, type TrustedProxies } from "../../auth/lockout.js";
import { hashPassword, MAX_PASSWORD_LENGTH, PasswordPolicyError, verifyPassword } from "../../auth/password.js";
import { issueRefreshToken } from "../../auth/refresh.js";
import { sameOrigin } from "../../auth/same-origin.js";

export interface AccountRoutesOptions {
  db?: Database.Database;
  trustedProxies?: TrustedProxies;
}

const passwordBody = z.object({
  currentPassword: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  newPassword: z.string(),
});

export const ACCOUNT_RESPONSE_SCHEMA = {
  200: z.object({
    subject: z.string(),
    username: z.string(),
    email: z.string().nullable(),
    emailVerified: z.boolean(),
    createdAt: z.string(),
  }),
  401: errorReply,
};

interface Caller {
  row: UserRow;
  familyId: string;
}

interface PasswordChange {
  sessionsRevoked: number;
  refreshToken: string;
  refreshExpiresAt: string;
}

const passwordSchema = {
  200: z.object({
    subject: z.string(),
    sessionsRevoked: z.number(),
    accessTokenExpiresAt: z.number(),
    refreshTokenExpiresAt: z.string(),
  }),
  400: errorReply,
  401: errorReply,
  403: errorReply,
  429: lockedOutReply,
};

const revokeOthersSchema = {
  200: z.object({ revoked: z.number(), tokensRevoked: z.number(), spared: z.string() }),
  401: errorReply,
  403: errorReply,
};

export const accountRoutes: FastifyPluginAsyncZod<AccountRoutesOptions> = async (app, options) => {
  const secure = await wardSecureCookies();
  const { WARD_PUBLIC_ORIGIN, WARD_TRUSTED_PROXIES } = await import("../../config.js");
  const trustedProxies = options.trustedProxies ?? WARD_TRUSTED_PROXIES;

  const database = async (): Promise<Database.Database> => options.db ?? (await getDb());

  async function callerFor(request: FastifyRequest): Promise<Caller | undefined> {
    const db = await database();
    const live = await liveAccessSession(db, request.headers.cookie, request.log);
    if (live === undefined) return undefined;

    const row = findUserBySubject(db, live.subject);
    if (row === undefined) return undefined;

    return { row, familyId: live.familyId };
  }

  app.get("/account", { schema: { response: ACCOUNT_RESPONSE_SCHEMA } }, async (request, reply) => {
    reply.header("cache-control", "no-store");

    const caller = await callerFor(request);
    if (caller === undefined) return unauthorized(reply);

    return reply.code(200).send({
      subject: caller.row.subject,
      username: caller.row.username,
      email: caller.row.email,
      emailVerified: caller.row.email_verified === 1,
      createdAt: caller.row.created_at,
    });
  });

  app.post("/account/password", { schema: { response: passwordSchema } }, async (request, reply) => {
    if (!sameOrigin(request, WARD_PUBLIC_ORIGIN)) return crossSite(reply);

    reply.header("cache-control", "no-store");

    const caller = await callerFor(request);
    if (caller === undefined) return unauthorized(reply);

    const target: LockoutTarget = {
      surface: "account_password",
      address: lockoutKey(request, trustedProxies),
      account: foldUsername(caller.row.username),
    };

    const gate = reserveAttempt(target);
    if (!gate.allowed) return lockedOut(reply, gate.retryAfterSeconds);
    const { attempt } = gate;

    try {
      const body = passwordBody.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: "invalid_request" });
      }

      const db = await database();

      const wrongPassword = () => {
        attempt.fail(target.account);
        recordAudit(db, {
          actorKind: "account",
          actorSubject: caller.row.subject,
          actorLabel: caller.row.username,
          action: "user.password_change_failed",
          targetKind: "user",
          targetId: caller.row.subject,
          detail: { ip: target.address, session: caller.familyId },
        });
        return reply.code(401).send({ error: "invalid_credentials" });
      };

      const ok = await verifyPassword(body.data.currentPassword, caller.row.password_hash);
      if (!ok) return wrongPassword();

      let passwordHash: string;
      try {
        passwordHash = await hashPassword(body.data.newPassword);
      } catch (error) {
        if (error instanceof PasswordPolicyError) {
          attempt.succeed(target.account);
          return reply.code(400).send({ error: error.code });
        }
        throw error;
      }

      const familyId = newFamilyId();
      const access = await mintAccessToken(caller.row.subject, familyId);

      // The checks above take time, so the account and the caller's session are read again in the step that writes.
      const result = db.transaction((): PasswordChange | "invalid_credentials" | "unauthorized" => {
        const current = findUserBySubject(db, caller.row.subject);
        if (current === undefined) return "unauthorized";
        if (current.password_hash !== caller.row.password_hash || current.disabled_at !== null) {
          return "invalid_credentials";
        }

        const families = new Set(listLiveTokensForSubject(db, caller.row.subject).map((row) => row.family_id));
        if (!families.has(caller.familyId)) return "unauthorized";

        setPasswordHash(db, caller.row.subject, passwordHash);
        revokeAllForSubject(db, caller.row.subject, "admin");

        const issued = issueRefreshToken(db, caller.row.subject, { familyId });

        recordAudit(db, {
          actorKind: "account",
          actorSubject: caller.row.subject,
          actorLabel: caller.row.username,
          action: "user.password_change",
          targetKind: "user",
          targetId: caller.row.subject,
          detail: {
            sessionsRevoked: families.size,
            previousSession: caller.familyId,
            session: familyId,
            ip: target.address,
          },
        });

        return {
          sessionsRevoked: families.size,
          refreshToken: issued.token,
          refreshExpiresAt: issued.row.expires_at,
        };
      })();
      if (result === "invalid_credentials") return wrongPassword();
      if (result === "unauthorized") return unauthorized(reply);

      attempt.succeed(target.account);

      for (const cookie of sessionCookies({
        accessToken: access.token,
        refreshToken: result.refreshToken,
        secure,
      })) {
        reply.header("set-cookie", cookie);
      }

      request.log.info(
        { subject: caller.row.subject, family: familyId, sessionsRevoked: result.sessionsRevoked },
        "self-service password change rotated the session",
      );

      return reply.code(200).send({
        subject: caller.row.subject,
        sessionsRevoked: result.sessionsRevoked,
        accessTokenExpiresAt: access.expiresAt,
        refreshTokenExpiresAt: result.refreshExpiresAt,
      });
    } finally {
      attempt.release();
    }
  });

  app.post("/account/sessions/revoke-others", { schema: { response: revokeOthersSchema } }, async (request, reply) => {
    if (!sameOrigin(request, WARD_PUBLIC_ORIGIN)) return crossSite(reply);

    reply.header("cache-control", "no-store");

    const caller = await callerFor(request);
    if (caller === undefined) return unauthorized(reply);

    const db = await database();

    const result = db.transaction((): { revoked: number; tokensRevoked: number } => {
      const others = new Set(
        listLiveTokensForSubject(db, caller.row.subject)
          .map((row) => row.family_id)
          .filter((family) => family !== caller.familyId),
      );

      const tokensRevoked = revokeAllForSubjectExceptFamily(db, caller.row.subject, caller.familyId, "logout");

      if (tokensRevoked > 0) {
        recordAudit(db, {
          actorKind: "account",
          actorSubject: caller.row.subject,
          actorLabel: caller.row.username,
          action: "session.revoke_others",
          targetKind: "user",
          targetId: caller.row.subject,
          detail: {
            sessionsRevoked: others.size,
            tokensRevoked,
            spared: caller.familyId,
            ip: lockoutKey(request, trustedProxies),
          },
        });
      }

      return { revoked: others.size, tokensRevoked };
    })();

    request.log.info(
      { subject: caller.row.subject, spared: caller.familyId, revoked: result.revoked },
      "self-service revoke of other sessions",
    );

    return reply.code(200).send({
      revoked: result.revoked,
      tokensRevoked: result.tokensRevoked,
      spared: caller.familyId,
    });
  });
};

function unauthorized(reply: FastifyReply): FastifyReply {
  return reply.code(401).send({ error: "unauthorized" });
}

function crossSite(reply: FastifyReply): FastifyReply {
  return reply.code(403).send({ error: "cross_site" });
}

function lockedOut(reply: FastifyReply, retryAfterSeconds: number): FastifyReply {
  reply.header("retry-after", String(retryAfterSeconds));
  return reply.code(429).send({ error: "too_many_attempts", retryAfterSeconds });
}

function lockoutKey(request: FastifyRequest, trustedProxies: TrustedProxies): string {
  return lockoutKeyFor(request.socket.remoteAddress, request.headers["x-forwarded-for"], {
    trustedProxies,
    warn: (detail, message) => {
      request.log.warn(detail, message);
    },
  });
}
