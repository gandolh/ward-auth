import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import type { MailTransport } from "../../config.js";

import { getApp, type AppRow } from "../../db/apps.js";
import { recordAudit } from "../../db/audit-log.js";
import { getDb } from "../../db/connection.js";
import { listRolesInApp } from "../../db/grants.js";
import { findUserBySubject } from "../../db/users.js";
import { appNotificationMail, NOTIFY_MAIL_SUBJECT_MAX, NOTIFY_TEXT_MAX } from "../../mail/templates.js";
import { errorReply } from "../../lib/replies.js";
import { sendMail } from "../../mail/transport.js";
import { CLIENT_ASSERTION_TYPE, verifyClientAssertion } from "../../oidc/client-auth.js";

export const NOTIFY_LIMIT = 2_000;
export const NOTIFY_WINDOW_MS = 24 * 60 * 60 * 1000;

export const NOTIFY_BODY_LIMIT = 256 * 1024;

export interface NotifyLimiter {
  take(appSlug: string, now?: number): boolean;
}

export function createNotifyLimiter(limit: number = NOTIFY_LIMIT, windowMs: number = NOTIFY_WINDOW_MS): NotifyLimiter {
  const admitted = new Map<string, number[]>();

  return {
    take(appSlug: string, now: number = Date.now()): boolean {
      let stamps = admitted.get(appSlug);
      if (stamps === undefined) {
        stamps = [];
        admitted.set(appSlug, stamps);
      }

      const cutoff = now - windowMs;
      let expired = 0;
      let stamp = stamps[0];
      while (stamp !== undefined && stamp <= cutoff) {
        expired += 1;
        stamp = stamps[expired];
      }
      if (expired > 0) stamps.splice(0, expired);

      if (stamps.length >= limit) return false;
      stamps.push(now);
      return true;
    },
  };
}

export interface NotifyRoutesOptions {
  db?: Database.Database;
  transport?: MailTransport;
  limiter?: NotifyLimiter;
  issuer?: string;
}

// eslint-disable-next-line no-control-regex
const ANY_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

// eslint-disable-next-line no-control-regex
const CONTROL_EXCEPT_WHITESPACE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

const notifyBody = z.strictObject({
  subject: z.string().min(1).max(64),
  mailSubject: z
    .string()
    .trim()
    .min(1)
    .max(NOTIFY_MAIL_SUBJECT_MAX)
    .refine((value) => !ANY_CONTROL.test(value)),
  text: z
    .string()
    .max(NOTIFY_TEXT_MAX)
    .refine((value) => value.trim().length > 0)
    .refine((value) => !CONTROL_EXCEPT_WHITESPACE.test(value)),
});

export type NotifyRefusal =
  "rate_limited" | "invalid_body" | "unknown_subject" | "disabled" | "no_verified_email" | "no_grant" | "unknown_app";

type Recipient = { ok: true; email: string; app: AppRow } | { ok: false; reason: NotifyRefusal };

function findRecipient(db: Database.Database, subject: string, appSlug: string): Recipient {
  const user = findUserBySubject(db, subject);
  if (user === undefined) return { ok: false, reason: "unknown_subject" };
  if (user.disabled_at !== null) return { ok: false, reason: "disabled" };
  if (user.email === null || user.email_verified !== 1) {
    return { ok: false, reason: "no_verified_email" };
  }
  if (listRolesInApp(db, subject, appSlug).length === 0) return { ok: false, reason: "no_grant" };

  const app = getApp(db, appSlug);
  if (app === undefined) return { ok: false, reason: "unknown_app" };

  return { ok: true, email: user.email, app };
}

function claimedSubject(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const value = (body as { subject?: unknown }).subject;
  return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : undefined;
}

function withoutCredentials(body: unknown): unknown {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return body;
  const { client_assertion_type: _type, client_assertion: _assertion, ...rest } = body as Record<string, unknown>;
  return rest;
}

function presentedAssertion(body: unknown): { type: string; assertion: string } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { client_assertion_type: type, client_assertion: assertion } = body as Record<string, unknown>;
  return typeof type === "string" && typeof assertion === "string" && assertion.length > 0
    ? { type, assertion }
    : undefined;
}

interface Caller {
  appSlug: string;
}

export const NOTIFY_ROUTE_SCHEMA = {
  200: z.object({ sent: z.boolean() }),
  401: errorReply,
  503: errorReply,
};

export const notifyRoutes: FastifyPluginAsyncZod<NotifyRoutesOptions> = async (app, options) => {
  const database = async (): Promise<Database.Database> => options.db ?? (await getDb());
  const transport = async (): Promise<MailTransport> => options.transport ?? (await import("../../config.js")).MAIL;

  const limiter = options.limiter ?? createNotifyLimiter();

  const callers = new WeakMap<FastifyRequest, Caller>();

  app.post(
    "/notify",
    {
      bodyLimit: NOTIFY_BODY_LIMIT,
      schema: { response: NOTIFY_ROUTE_SCHEMA },
      onRequest: async (_request, reply) => {
        reply.header("cache-control", "no-store");
      },
      preHandler: async (request, reply) => {
        const presented = presentedAssertion(request.body);
        if (presented === undefined) {
          request.log.warn({ reason: "absent" }, "notify: refusing a request with no client assertion");
          return reply.code(401).send({ error: "invalid_client" });
        }

        const issuer = options.issuer ?? (await import("../../config.js")).OIDC?.issuer;
        const client =
          issuer === undefined || presented.type !== CLIENT_ASSERTION_TYPE
            ? ({ ok: false, reason: "not_accepted" } as const)
            : await verifyClientAssertion(await database(), presented.assertion, {
                audience: issuer,
              });
        if (!client.ok) {
          request.log.warn({ reason: client.reason }, "notify: refusing a request with no usable client assertion");
          return reply.code(401).send({ error: "invalid_client" });
        }

        callers.set(request, { appSlug: client.clientId });
      },
    },
    async (request, reply) => {
      const caller = callers.get(request);
      if (caller === undefined) {
        throw new Error("notify: handler reached without an authenticated app");
      }

      const db = await database();
      const slug = caller.appSlug;
      const target = claimedSubject(request.body);

      const audit = (action: string, detail: Record<string, unknown>): void => {
        recordAudit(db, {
          actorKind: "system",
          actorLabel: `app:${slug}`,
          action,
          targetKind: target === undefined ? null : "user",
          targetId: target ?? null,
          detail: {
            app: slug,
            auth: "client_assertion",
            ...detail,
          },
        });
      };

      const refuse = (reason: NotifyRefusal): { sent: false } => {
        audit("notify.refused", { reason });
        const level = reason === "rate_limited" || reason === "invalid_body" ? "warn" : "debug";
        request.log[level]({ app: slug, reason }, "notify: refused");
        return { sent: false };
      };

      if (!limiter.take(slug)) return refuse("rate_limited");

      const parsed = notifyBody.safeParse(withoutCredentials(request.body));
      if (!parsed.success) return refuse("invalid_body");

      const { subject, mailSubject, text } = parsed.data;
      const recipient = findRecipient(db, subject, slug);
      if (!recipient.ok) return refuse(recipient.reason);

      const mail = appNotificationMail({
        to: recipient.email,
        appName: recipient.app.name,
        mailSubject,
        text,
      });

      const via = await transport();
      let messageId: string;
      try {
        messageId = (await sendMail(mail, via)).messageId;
      } catch (error) {
        request.log.error({ err: error, app: slug }, "notify: the mail could not be sent");
        audit("notify.failed", { transport: via.kind });
        return reply.code(503).send({ error: "mail_unavailable" });
      }

      audit("notify.sent", { transport: via.kind, messageId });
      return { sent: true };
    },
  );
};
