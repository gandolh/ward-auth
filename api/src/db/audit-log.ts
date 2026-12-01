import type Database from "better-sqlite3";
import { prepareOnce, requireRow } from "./prepared.js";

export type ActorKind = "superuser" | "account" | "system";

export type TargetKind = "user" | "app" | "grant" | "session" | "token";

export interface AuditLogRow {
  id: number;
  at: string;
  actor_kind: ActorKind;
  actor_subject: string | null;
  actor_label: string;
  action: string;
  target_kind: TargetKind | null;
  target_id: string | null;
  detail: string | null;
}

export const SUPERUSER_LABEL = "superuser";

export interface AuditEvent {
  actorKind: ActorKind;
  actorSubject?: string | null;
  actorLabel: string;
  action: string;
  targetKind?: TargetKind | null;
  targetId?: string | null;
  detail?: unknown;
}

const stmts = prepareOnce((db: Database.Database) => ({
  insert: db.prepare<
    [string, string | null, string, string, string | null, string | null, string | null],
    AuditLogRow
  >(`INSERT INTO audit_log (actor_kind, actor_subject, actor_label, action, target_kind, target_id, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING *`),

  count: db.prepare<[], number>(`SELECT count(*) FROM audit_log`),
}));

export function recordAudit(db: Database.Database, event: AuditEvent): AuditLogRow {
  return requireRow(
    stmts(db).insert.get(
      event.actorKind,
      event.actorSubject ?? null,
      event.actorLabel,
      event.action,
      event.targetKind ?? null,
      event.targetId ?? null,
      event.detail === undefined ? null : JSON.stringify(event.detail),
    ),
  );
}

export function grantTargetId(subject: string, appSlug: string, role: string): string {
  return [subject, appSlug, role].map(encodeURIComponent).join(":");
}

export interface GrantTarget {
  subject: string;
  appSlug: string;
  role: string;
}

export function parseGrantTargetId(targetId: string): GrantTarget | undefined {
  const parts = targetId.split(":");
  if (parts.length !== 3) return undefined;
  try {
    const [subject, appSlug, role] = parts.map(decodeURIComponent) as [string, string, string];
    return { subject, appSlug, role };
  } catch {
    return undefined;
  }
}

export interface AuditQuery {
  actorSubject?: string;
  actorKind?: ActorKind;
  actorLabel?: string;
  targetKind?: TargetKind;
  targetId?: string;
  action?: string;
  beforeId?: number;
  limit?: number;
}

export function listAudit(db: Database.Database, query: AuditQuery = {}): AuditLogRow[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (query.actorSubject !== undefined) {
    clauses.push("actor_subject = ?");
    params.push(query.actorSubject);
  }
  if (query.actorKind !== undefined) {
    clauses.push("actor_kind = ?");
    params.push(query.actorKind);
  }
  if (query.actorLabel !== undefined) {
    clauses.push("actor_label = ?");
    params.push(query.actorLabel);
  }
  if (query.targetKind !== undefined) {
    clauses.push("target_kind = ?");
    params.push(query.targetKind);
  }
  if (query.targetId !== undefined) {
    clauses.push("target_id = ?");
    params.push(query.targetId);
  }
  if (query.action !== undefined) {
    clauses.push("action = ?");
    params.push(query.action);
  }
  if (query.beforeId !== undefined) {
    clauses.push("id < ?");
    params.push(query.beforeId);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  params.push(query.limit ?? 100);

  return db
    .prepare<(string | number)[], AuditLogRow>(`SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ?`)
    .all(...params);
}

export function countAudit(db: Database.Database): number {
  return requireRow(stmts(db).count.pluck().get());
}
