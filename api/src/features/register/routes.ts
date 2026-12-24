import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { MailTransport } from "../../config.js";

import { checkLockout, lockoutKeyFor, recordFailure, type TrustedProxies } from "../../auth/lockout.js";
import { hashPassword, PasswordPolicyError } from "../../auth/password.js";
import {
  consumeEmailVerification,
  EMAIL_VERIFICATION_TTL_HOURS,
  issueEmailVerification,
} from "../../auth/verification.js";
import { getApp } from "../../db/apps.js";
import { grantTargetId, recordAudit } from "../../db/audit-log.js";
import { getDb } from "../../db/connection.js";
import { SELF_REGISTRATION_ACTOR, ensureGrant } from "../../db/grants.js";
import { createUser, UsernameLookalikeError, usernameSkeleton, type UserRow } from "../../db/users.js";
import { pageShell } from "../../lib/page-shell.js";
import { errorReply, lockedOutReply } from "../../lib/replies.js";
import { verificationLink, verificationMail } from "../../mail/templates.js";
import { sendMail } from "../../mail/transport.js";

const REGISTRATION_ACTOR_LABEL = "registration";

export interface RegisterRoutesOptions {
  db?: Database.Database;
  trustedProxies?: TrustedProxies;
}

const appSlug = z.string().trim().min(1).max(64);

const username = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\p{C}\p{Zs}]+(?: [^\p{C}\p{Zs}]+)*$/u, {
    message: "username contains a control character or unusual whitespace",
  });

const email = z.string().trim().max(254).pipe(z.email());

const password = z.string();

const registerBody = z.object({ app: appSlug, username, email, password });

const verifyQuery = z.object({
  token: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/, { message: "not a verification token" }),
});

const registerSchema = {
  201: z.object({
    subject: z.string(),
    username: z.string(),
    email: z.string().nullable(),
    emailVerified: z.boolean(),
    app: z.string(),
    role: z.string(),
    verificationSent: z.boolean(),
    verificationExpiresAt: z.string(),
  }),
  400: errorReply,
  403: errorReply,
  409: errorReply,
  429: lockedOutReply,
};

const verifySchema = { 200: z.object({ verified: z.literal(true) }), 400: errorReply };

export const registerRoutes: FastifyPluginAsyncZod<RegisterRoutesOptions> = async (app, options) => {
  const { MAIL, WARD_ADMIN_USERNAME, WARD_PUBLIC_ORIGIN, WARD_TRUSTED_PROXIES } = await import("../../config.js");
  const trustedProxies = options.trustedProxies ?? WARD_TRUSTED_PROXIES;

  const reservedSkeleton = usernameSkeleton(WARD_ADMIN_USERNAME);

  const database = async (): Promise<Database.Database> => options.db ?? (await getDb());

  app.post("/register", { schema: { response: registerSchema } }, async (request, reply) => {
    reply.header("cache-control", "no-store");

    const address = lockoutKey(request, trustedProxies);

    const gate = checkLockout({ surface: "register", address });
    if (!gate.allowed) {
      return lockedOut(reply, gate.retryAfterSeconds ?? 1);
    }

    const parsed = registerBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_request" });
    }

    const body = parsed.data;

    recordFailure({ surface: "register", address });

    const db = await database();
    const target = getApp(db, body.app);

    if (target === undefined || target.public_registration !== 1) {
      return registrationClosed(reply);
    }

    const baselineRole = target.baseline_role;
    if (baselineRole === null) {
      request.log.error(
        { app: target.slug },
        "app has public_registration set with no baseline_role; the schema CHECK should " +
          "have made this impossible. Registration refused — fix the row.",
      );
      return registrationClosed(reply);
    }

    let passwordHash: string;
    try {
      passwordHash = await hashPassword(body.password);
    } catch (error) {
      if (error instanceof PasswordPolicyError) {
        return reply.code(400).send({ error: error.code });
      }
      throw error;
    }

    if (usernameSkeleton(body.username) === reservedSkeleton) {
      return usernameTaken(reply);
    }

    let created: { user: UserRow; token: string; expiresAt: string };
    try {
      created = db.transaction((): { user: UserRow; token: string; expiresAt: string } => {
        const user = createUser(db, {
          username: body.username,
          passwordHash,
          email: body.email,
        });

        ensureGrant(db, {
          subject: user.subject,
          appSlug: target.slug,
          role: baselineRole,
          grantedBy: SELF_REGISTRATION_ACTOR,
        });

        const issued = issueEmailVerification(db, {
          subject: user.subject,
          email: body.email,
        });

        recordAudit(db, {
          actorKind: "account",
          actorSubject: user.subject,
          actorLabel: user.username,
          action: "user.register",
          targetKind: "user",
          targetId: user.subject,
          detail: { app: target.slug, role: baselineRole, ip: address },
        });

        recordAudit(db, {
          actorKind: "system",
          actorLabel: REGISTRATION_ACTOR_LABEL,
          action: "grant.create",
          targetKind: "grant",
          targetId: grantTargetId(user.subject, target.slug, baselineRole),
          detail: {
            subject: user.subject,
            app: target.slug,
            role: baselineRole,
            grantedBy: SELF_REGISTRATION_ACTOR,
          },
        });

        return { user, token: issued.token, expiresAt: issued.row.expires_at };
      })();
    } catch (error) {
      if (isUniqueViolation(error) || error instanceof UsernameLookalikeError) {
        return usernameTaken(reply);
      }
      throw error;
    }

    const sent = await deliverVerification({
      request,
      db,
      transport: MAIL,
      publicOrigin: WARD_PUBLIC_ORIGIN,
      user: created.user,
      email: body.email,
      appName: target.name,
      token: created.token,
    });

    request.log.info(
      {
        subject: created.user.subject,
        app: target.slug,
        role: baselineRole,
        verificationSent: sent,
      },
      "account registered",
    );

    return reply.code(201).send({
      subject: created.user.subject,
      username: created.user.username,
      email: created.user.email,
      emailVerified: false,
      app: target.slug,
      role: baselineRole,
      verificationSent: sent,
      verificationExpiresAt: created.expiresAt,
    });
  });

  await app.register(
    async (scope: FastifyInstance): Promise<void> => {
      scope.get(
        "/verify",
        {
          exposeHeadRoute: false,
          schema: { response: verifySchema },
        },
        async (request, reply) => {
          reply.header("cache-control", "no-store");
          reply.header("referrer-policy", "no-referrer");

          const query = verifyQuery.safeParse(request.query);
          if (!query.success) {
            return verifyAnswer(request, reply, 400, "invalid_request");
          }

          const db = await database();
          const outcome = consumeEmailVerification(db, query.data.token);

          if (outcome.status === "expired") {
            request.log.info({ outcome: "expired" }, "verification rejected");
            return verifyAnswer(request, reply, 400, "expired_token");
          }
          if (outcome.status === "invalid") {
            request.log.info({ outcome: "invalid" }, "verification rejected");
            return verifyAnswer(request, reply, 400, "invalid_token");
          }

          request.log.info({ subject: outcome.subject }, "email verified");
          return verifyAnswer(request, reply, 200, "verified");
        },
      );
    },
    { logSerializers: verifyLogSerializers },
  );
};

async function deliverVerification(params: {
  request: FastifyRequest;
  db: Database.Database;
  transport: MailTransport;
  publicOrigin: string;
  user: UserRow;
  email: string;
  appName: string;
  token: string;
}): Promise<boolean> {
  const message = verificationMail({
    to: params.email,
    username: params.user.username,
    appName: params.appName,
    link: verificationLink(params.publicOrigin, params.token),
    expiresInHours: EMAIL_VERIFICATION_TTL_HOURS,
  });

  try {
    const result = await sendMail(message, params.transport);
    params.request.log.info(
      {
        subject: params.user.subject,
        transport: result.kind,
        path: result.kind === "file" ? result.path : undefined,
      },
      "verification mail sent",
    );
    return result.kind === "smtp";
  } catch (error) {
    params.request.log.error(
      { err: error, subject: params.user.subject },
      "verification mail could not be sent; the account exists and is unverified",
    );
    recordAudit(params.db, {
      actorKind: "system",
      actorLabel: REGISTRATION_ACTOR_LABEL,
      action: "user.verification_mail_failed",
      targetKind: "user",
      targetId: params.user.subject,
      detail: { transport: params.transport.kind },
    });
    return false;
  }
}

function usernameTaken(reply: FastifyReply): FastifyReply {
  return reply.code(409).send({ error: "username_taken" });
}

function registrationClosed(reply: FastifyReply): FastifyReply {
  return reply.code(403).send({ error: "registration_closed" });
}

function lockedOut(reply: FastifyReply, retryAfterSeconds: number): FastifyReply {
  reply.header("retry-after", String(retryAfterSeconds));
  return reply.code(429).send({ error: "too_many_attempts", retryAfterSeconds });
}

type VerifyOutcome = "verified" | "expired_token" | "invalid_token" | "invalid_request";

function verifyAnswer(
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  outcome: VerifyOutcome,
): FastifyReply {
  if (!prefersHtml(request.headers.accept)) {
    return reply.code(status).send(outcome === "verified" ? { verified: true } : { error: outcome });
  }

  reply.type("text/html; charset=utf-8");
  return reply.code(status).send(verifyPage(outcome));
}

function prefersHtml(accept: string | undefined): boolean {
  return typeof accept === "string" && accept.includes("text/html");
}

function verifyPage(outcome: VerifyOutcome): string {
  const { title, message } = {
    verified: {
      title: "Email confirmed",
      message: "Your email address is confirmed. You can close this page and sign in.",
    },
    expired_token: {
      title: "Link expired",
      message:
        "This confirmation link has expired. Sign in. Ward cannot send a new one yet. Your account " +
        "still works, the address is just not confirmed yet.",
    },
    invalid_token: {
      title: "Link not valid",
      message:
        "This confirmation link is not valid. It may have expired, or it may have been used already, in which " +
        "case there is nothing left to do. Your account still works.",
    },
    invalid_request: {
      title: "Link not valid",
      message: "This confirmation link is incomplete. Check that it was copied in full.",
    },
  }[outcome];

  return pageShell({
    title,
    body: `<p>${message}</p>`,
    headExtra: '<meta name="referrer" content="no-referrer">\n  ',
  });
}

/**
 * The redacting `req` serializer for the `/verify` scope.
 *
 * Fastify's default serializer logs `url`, and on this one route the URL is a
 * credential. This replaces the query string wholesale rather than the `token`
 * parameter specifically, so a parameter added later cannot leak by being
 * forgotten here.
 *
 * The cast is on the **return type only**. Fastify types a log serializer as
 * returning `string`, while pino's serializers may return any value and the
 * built-in `req` serializer it replaces returns an object — so the honest shape
 * cannot be expressed against the declared type. Everything else about the
 * value matches what Fastify would have logged.
 */
const verifyLogSerializers: Record<string, (value: unknown) => string> = {
  req: ((request: FastifyRequest): unknown => ({
    method: request.method,
    url: withoutQuery(request.url),
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket.remotePort,
  })) as unknown as (value: unknown) => string,
};

function withoutQuery(url: string): string {
  const mark = url.indexOf("?");
  return mark === -1 ? url : `${url.slice(0, mark)}?<redacted>`;
}

function lockoutKey(request: FastifyRequest, trustedProxies: TrustedProxies): string {
  return lockoutKeyFor(request.socket.remoteAddress, request.headers["x-forwarded-for"], {
    trustedProxies,
    warn: (detail, message) => {
      request.log.warn(detail, message);
    },
  });
}

/**
 * A PRIMARY KEY or UNIQUE collision from better-sqlite3.
 *
 * Matched on `code` rather than on the message, for the reason
 * `features/admin/support.ts` records: the messages name columns
 * (`UNIQUE constraint failed: users.username_folded`), so a route that branches
 * on that string leaks the schema if it ever echoes it and breaks silently the
 * next time a migration renames anything. Duplicated here rather than imported
 * because `support.ts` belongs to the console admin plugins and this route is
 * not one of them — a two-line predicate is a better dependency than a shared
 * module reaching across plugin boundaries.
 */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code: unknown = (error as { code?: unknown }).code;
  return code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY";
}
