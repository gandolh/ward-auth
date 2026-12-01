import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import { z } from "zod";

import { recordConsoleAudit } from "../../audit.js";
import { requireConsoleSession } from "../../auth/console-guard.js";
import { errorReply } from "../../lib/replies.js";
import {
  listLiveTokensForSubject,
  revokeAllForSubject,
  revokeFamily,
  type RefreshTokenRow,
} from "../../db/refresh-tokens.js";
import { findUserBySubject } from "../../db/users.js";
import { databaseResolver, type AdminRoutesOptions } from "./support.js";

const subjectParams = z.object({
  subject: z.string().min(1).max(64),
});

const familyParams = z.object({
  subject: z.string().min(1).max(64),
  familyId: z.string().min(1).max(128),
});

export interface SessionView {
  familyId: string;
  issuedAt: string;
  expiresAt: string;
  usedAt: string | null;
}

function sessionView(row: RefreshTokenRow): SessionView {
  return {
    familyId: row.family_id,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
  };
}

function liveSessions(db: Database.Database, subject: string): SessionView[] {
  const seen = new Set<string>();
  const sessions: SessionView[] = [];

  for (const row of listLiveTokensForSubject(db, subject)) {
    if (seen.has(row.family_id)) continue;
    seen.add(row.family_id);
    sessions.push(sessionView(row));
  }

  return sessions;
}

const sessionViewSchema = z.object({
  familyId: z.string(),
  issuedAt: z.string(),
  expiresAt: z.string(),
  usedAt: z.string().nullable(),
});
const listSchema = {
  200: z.object({ sessions: z.array(sessionViewSchema), total: z.number() }),
  400: errorReply,
  404: errorReply,
};
const revokeOneSchema = {
  200: z.object({ subject: z.string(), familyId: z.string(), revoked: z.number(), changed: z.boolean() }),
  400: errorReply,
  404: errorReply,
};
const revokeAllSchema = {
  200: z.object({ subject: z.string(), revoked: z.number(), tokensRevoked: z.number(), changed: z.boolean() }),
  400: errorReply,
  404: errorReply,
};

export const adminSessionsRoutes: FastifyPluginAsyncZod<AdminRoutesOptions> = async (app, options) => {
  const database = databaseResolver(options);

  app.addHook("preValidation", requireConsoleSession);

  app.get(
    "/console/accounts/:subject/sessions",
    { schema: { params: subjectParams, response: listSchema } },
    async (request, reply) => {
      reply.header("cache-control", "no-store");

      const db = await database();
      const account = findUserBySubject(db, request.params.subject);
      if (account === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      const sessions = liveSessions(db, account.subject);
      return reply.code(200).send({ sessions, total: sessions.length });
    },
  );

  app.delete(
    "/console/accounts/:subject/sessions/:familyId",
    { schema: { params: familyParams, response: revokeOneSchema } },
    async (request, reply) => {
      reply.header("cache-control", "no-store");

      const db = await database();
      const account = findUserBySubject(db, request.params.subject);
      if (account === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      const owned = liveSessions(db, account.subject).some((session) => session.familyId === request.params.familyId);
      if (!owned) {
        return reply.code(404).send({ error: "session_not_found" });
      }

      const revoked = db.transaction((): number => {
        const count = revokeFamily(db, request.params.familyId, "admin");

        if (count > 0) {
          recordConsoleAudit(db, request, {
            action: "session.revoke",
            targetKind: "session",
            targetId: request.params.familyId,
            detail: {
              subject: account.subject,
              username: account.username,
              tokensRevoked: count,
            },
          });
        }

        return count;
      })();

      return reply.code(200).send({
        subject: account.subject,
        familyId: request.params.familyId,
        revoked,
        changed: revoked > 0,
      });
    },
  );

  app.post(
    "/console/accounts/:subject/sessions/revoke",
    { schema: { params: subjectParams, response: revokeAllSchema } },
    async (request, reply) => {
      reply.header("cache-control", "no-store");

      const db = await database();
      const account = findUserBySubject(db, request.params.subject);
      if (account === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      const result = db.transaction((): { revoked: number; tokensRevoked: number } => {
        const families = liveSessions(db, account.subject).length;
        const tokensRevoked = revokeAllForSubject(db, account.subject, "admin");

        if (tokensRevoked > 0) {
          recordConsoleAudit(db, request, {
            action: "session.revoke_all",
            targetKind: "user",
            targetId: account.subject,
            detail: {
              username: account.username,
              sessionsRevoked: families,
              tokensRevoked,
            },
          });
        }

        return { revoked: families, tokensRevoked };
      })();

      return reply.code(200).send({
        subject: account.subject,
        revoked: result.revoked,
        tokensRevoked: result.tokensRevoked,
        changed: result.tokensRevoked > 0,
      });
    },
  );
};
