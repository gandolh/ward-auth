import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import { z } from "zod";

import { requireConsoleSession } from "../../auth/console-guard.js";
import { errorReply } from "../../lib/replies.js";
import { countAudit, listAudit, type AuditLogRow, type AuditQuery } from "../../db/audit-log.js";
import { databaseResolver, type AdminRoutesOptions } from "./support.js";

const auditQuery = z.object({
  actorKind: z.enum(["superuser", "account", "system"]).optional(),
  actorSubject: z.string().min(1).max(64).optional(),
  actorLabel: z.string().min(1).max(256).optional(),
  targetKind: z.enum(["user", "app", "grant", "session", "token"]).optional(),
  targetId: z.string().min(1).max(1024).optional(),
  action: z.string().min(1).max(128).optional(),
  beforeId: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface AuditRowView {
  id: number;
  at: string;
  actorKind: AuditLogRow["actor_kind"];
  actorSubject: string | null;
  actorLabel: string;
  action: string;
  targetKind: AuditLogRow["target_kind"];
  targetId: string | null;
  detail: unknown;
}

function parseDetail(detail: string | null): unknown {
  if (detail === null) return null;
  try {
    return JSON.parse(detail);
  } catch {
    return detail;
  }
}

function auditView(row: AuditLogRow): AuditRowView {
  return {
    id: row.id,
    at: row.at,
    actorKind: row.actor_kind,
    actorSubject: row.actor_subject,
    actorLabel: row.actor_label,
    action: row.action,
    targetKind: row.target_kind,
    targetId: row.target_id,
    detail: parseDetail(row.detail),
  };
}

const auditRowSchema = z.object({
  id: z.number(),
  at: z.string(),
  actorKind: z.string(),
  actorSubject: z.string().nullable(),
  actorLabel: z.string(),
  action: z.string(),
  targetKind: z.string().nullable(),
  targetId: z.string().nullable(),
  detail: z.unknown(),
});
const listSchema = {
  200: z.object({ entries: z.array(auditRowSchema), total: z.number(), nextBeforeId: z.number().nullable() }),
  400: errorReply,
};

export const adminAuditRoutes: FastifyPluginAsyncZod<AdminRoutesOptions> = async (app, options) => {
  const database = databaseResolver(options);

  app.addHook("preValidation", requireConsoleSession);

  app.get("/console/audit", { schema: { querystring: auditQuery, response: listSchema } }, async (request, reply) => {
    reply.header("cache-control", "no-store");

    const { limit, ...filters } = request.query;
    const query: AuditQuery = { ...filters, limit };

    const db = await database();
    const rows = listAudit(db, query);
    const oldest = rows.at(-1);

    return reply.code(200).send({
      entries: rows.map(auditView),
      total: countAudit(db),
      nextBeforeId: oldest === undefined || rows.length < limit ? null : oldest.id,
    });
  });
};
