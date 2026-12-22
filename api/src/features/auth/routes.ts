import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { recordAudit } from "../../db/audit-log.js";
import { errorReply, lockedOutReply } from "../../lib/replies.js";
import { getDb } from "../../db/connection.js";
import { findUserBySubject, findUserByUsername, foldUsername } from "../../db/users.js";
import { mintAccessToken } from "../../tokens/service.js";
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  clearedSessionCookies,
  readCookies,
  sessionCookies,
  wardSecureCookies,
} from "../../auth/cookie.js";
import { lockoutKeyFor, reserveAttempt, type TrustedProxies } from "../../auth/lockout.js";
import { MAX_PASSWORD_LENGTH, spendDummyHash, verifyPassword } from "../../auth/password.js";
import {
  endSession,
  issueRefreshToken,
  refreshCookieMaxAge,
  rotateRefreshToken,
  sessionForRefreshToken,
  type IssuedRefreshToken,
} from "../../auth/refresh.js";
import { sameOrigin } from "../../auth/same-origin.js";
import { newFamilyId } from "../../db/refresh-tokens.js";

export interface AuthRoutesOptions {
  db?: Database.Database;
  trustedProxies?: TrustedProxies;
}

const loginBody = z.object({
  username: z.string().trim().min(1).max(256),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});

const refreshBody = z.object({ refreshToken: z.string().min(1).max(512).optional() }).optional();

const loginSchema = {
  200: z.object({
    subject: z.string(),
    username: z.string(),
    emailVerified: z.boolean(),
    accessTokenExpiresAt: z.number(),
    refreshTokenExpiresAt: z.string(),
  }),
  400: errorReply,
  401: errorReply,
  403: errorReply,
  429: lockedOutReply,
};

const refreshSchema = {
  200: z.object({ subject: z.string(), accessTokenExpiresAt: z.number(), refreshTokenExpiresAt: z.string() }),
  401: errorReply,
  403: errorReply,
};

const logoutSchema = { 204: z.null(), 403: errorReply };

export const authRoutes: FastifyPluginAsyncZod<AuthRoutesOptions> = async (app, options) => {
  const secure = await wardSecureCookies();

  const { WARD_PUBLIC_ORIGIN, WARD_TRUSTED_PROXIES } = await import("../../config.js");

  const trustedProxies = options.trustedProxies ?? WARD_TRUSTED_PROXIES;

  const database = async (): Promise<Database.Database> => options.db ?? (await getDb());

  const login = async (request: FastifyRequest, reply: FastifyReply) => {
    const address = lockoutKey(request, trustedProxies);

    const gate = reserveAttempt({ surface: "login", address });
    if (!gate.allowed) {
      return lockedOut(reply, gate.retryAfterSeconds);
    }
    const { attempt } = gate;

    try {
      const parsed = loginBody.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_request" });
      }

      const { username, password } = parsed.data;

      const account = foldUsername(username);

      const db = await database();
      const user = findUserByUsername(db, username);

      const ok =
        user === undefined ? await spendDummyHash(password) : await verifyPassword(password, user.password_hash);

      const refuse = (reason: "invalid_credentials" | "account_disabled") => {
        attempt.fail(account);
        if (reason === "account_disabled") return reply.code(403).send({ error: reason });

        if (user !== undefined) {
          recordAudit(db, {
            actorKind: "account",
            actorSubject: user.subject,
            actorLabel: user.username,
            action: "session.login_failed",
            targetKind: "user",
            targetId: user.subject,
            detail: { ip: address },
          });
        }
        return reply.code(401).send({ error: reason });
      };

      if (user === undefined || !ok) return refuse("invalid_credentials");
      if (user.disabled_at !== null) return refuse("account_disabled");

      const familyId = newFamilyId();
      const access = await mintAccessToken(user.subject, familyId);
      const shown = new Set(readCookies(request.headers.cookie, REFRESH_COOKIE_NAME));

      // The password check and the signature take time, so the account is read again in the step that opens the session.
      // The new session takes the place of the ones whose cookies came with the request, whoever they belong to.
      const issued = db.transaction((): IssuedRefreshToken | "invalid_credentials" | "account_disabled" => {
        const current = findUserBySubject(db, user.subject);
        if (current?.password_hash !== user.password_hash) return "invalid_credentials";
        if (current.disabled_at !== null) return "account_disabled";

        for (const token of shown) endSession(db, token);
        const opened = issueRefreshToken(db, user.subject, { familyId });
        recordAudit(db, {
          actorKind: "account",
          actorSubject: user.subject,
          actorLabel: user.username,
          action: "session.login",
          targetKind: "session",
          targetId: familyId,
          detail: { jti: access.jti, ip: address },
        });
        return opened;
      })();
      if (typeof issued === "string") return refuse(issued);

      attempt.succeed(account);

      setSessionCookies(reply, {
        accessToken: access.token,
        refreshToken: issued.token,
        secure,
      });

      request.log.info({ subject: user.subject, jti: access.jti, family: familyId }, "login succeeded");

      return reply.code(200).send({
        subject: user.subject,
        username: user.username,
        emailVerified: user.email_verified === 1,
        accessTokenExpiresAt: access.expiresAt,
        refreshTokenExpiresAt: issued.row.expires_at,
      });
    } finally {
      attempt.release();
    }
  };
  app.post("/login", { schema: { response: loginSchema } }, login);
  // The refresh cookie's path is /ward-api/refresh, so a browser shows it here and not to /login. A request that can end
  // the session of a cookie comes from Ward's own page only, as for /refresh and /refresh/logout.
  app.post("/refresh/login", { schema: { response: loginSchema } }, async (request, reply) => {
    if (!sameOrigin(request, WARD_PUBLIC_ORIGIN)) {
      return crossSite(reply);
    }
    return login(request, reply);
  });

  app.post("/refresh", { schema: { response: refreshSchema } }, async (request, reply) => {
    if (!sameOrigin(request, WARD_PUBLIC_ORIGIN)) {
      return crossSite(reply);
    }

    const parsedBody = refreshBody.safeParse(request.body);
    const cookies = readCookies(request.headers.cookie, REFRESH_COOKIE_NAME);

    if (cookies.length > 1) {
      request.log.info({ outcome: "several_cookies" }, "refresh rejected");
      return refreshRejected(reply, secure, { clearCookies: false });
    }

    const presented = cookies[0] ?? (parsedBody.success ? parsedBody.data?.refreshToken : undefined);

    if (presented === undefined) {
      return reply.code(401).send({ error: "invalid_refresh" });
    }

    const address = lockoutKey(request, trustedProxies);
    const db = await database();

    const session = sessionForRefreshToken(db, presented);
    if (session === undefined) {
      request.log.info({ outcome: "unknown" }, "refresh rejected");
      return refreshRejected(reply, secure);
    }
    const subject = session.subject;

    const access = await mintAccessToken(subject, session.familyId);
    const outcome = rotateRefreshToken(db, presented, new Date(), { presentedBy: address });

    if (outcome.status !== "rotated") {
      if (outcome.status === "reuse_detected" && outcome.revoked > 0) {
        request.log.warn(
          {
            subject: outcome.subject,
            family: outcome.familyId,
            tokensRevoked: outcome.revoked,
            ip: address,
          },
          "refresh token reuse detected; revoked the whole family",
        );
      } else if (outcome.status === "refresh_raced") {
        request.log.info(
          { subject: outcome.subject, family: outcome.familyId, ip: address },
          "refresh token raced; left the family alive",
        );
      } else {
        request.log.info({ outcome: outcome.status }, "refresh rejected");
      }
      return refreshRejected(reply, secure, {
        clearCookies: outcome.status !== "refresh_raced",
      });
    }

    setSessionCookies(reply, {
      accessToken: access.token,
      refreshToken: outcome.refreshToken,
      secure,
      refreshMaxAgeSeconds: refreshCookieMaxAge(outcome.row),
    });

    request.log.info({ subject: outcome.subject, jti: access.jti, family: outcome.row.family_id }, "refresh rotated");

    return reply.code(200).send({
      subject: outcome.subject,
      accessTokenExpiresAt: access.expiresAt,
      refreshTokenExpiresAt: outcome.row.expires_at,
    });
  });

  const logout = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!sameOrigin(request, WARD_PUBLIC_ORIGIN)) {
      return crossSite(reply);
    }

    const parsedBody = refreshBody.safeParse(request.body);
    const bodyToken = parsedBody.success ? parsedBody.data?.refreshToken : undefined;
    const cookies = readCookies(request.headers.cookie, REFRESH_COOKIE_NAME);
    const presented = cookies.length > 0 ? [...new Set(cookies)] : bodyToken === undefined ? [] : [bodyToken];

    if (presented.length === 0) {
      return reply.code(204).send();
    }

    const db = await database();
    for (const token of presented) {
      const result = endSession(db, token);
      if (result.ended) {
        request.log.info(
          { subject: result.subject, family: result.familyId, tokensRevoked: result.revoked },
          "logout revoked session family",
        );
      }
    }

    clearSessionCookies(reply, secure);
    return reply.code(204).send();
  };
  app.post("/logout", { schema: { response: logoutSchema } }, logout);
  app.post("/refresh/logout", { schema: { response: logoutSchema } }, logout);
};

function lockoutKey(request: FastifyRequest, trustedProxies: TrustedProxies): string {
  return lockoutKeyFor(request.socket.remoteAddress, request.headers["x-forwarded-for"], {
    trustedProxies,
    warn: (detail, message) => {
      request.log.warn(detail, message);
    },
  });
}

function crossSite(reply: FastifyReply): FastifyReply {
  return reply.code(403).send({ error: "cross_site" });
}

function lockedOut(reply: FastifyReply, retryAfterSeconds: number): FastifyReply {
  reply.header("retry-after", String(retryAfterSeconds));
  return reply.code(429).send({ error: "too_many_attempts", retryAfterSeconds });
}

function refreshRejected(reply: FastifyReply, secure: boolean, options: { clearCookies?: boolean } = {}): FastifyReply {
  if (options.clearCookies ?? true) {
    clearSessionCookies(reply, secure);
  }
  return reply.code(401).send({ error: "invalid_refresh" });
}

function setSessionCookies(
  reply: FastifyReply,
  params: {
    accessToken: string;
    refreshToken: string;
    secure: boolean;
    refreshMaxAgeSeconds?: number;
  },
): void {
  for (const cookie of sessionCookies(params)) {
    reply.header("set-cookie", cookie);
  }
}

function clearSessionCookies(reply: FastifyReply, secure: boolean): void {
  for (const cookie of clearedSessionCookies({ secure })) {
    reply.header("set-cookie", cookie);
  }
}

export { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME };
