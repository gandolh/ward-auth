import type Database from "better-sqlite3";
import { prepareOnce, requireRow } from "./prepared.js";

export interface GrantRow {
  subject: string;
  app_slug: string;
  role: string;
  granted_at: string;
  granted_by: string;
}

export const SUPERUSER_ACTOR = "superuser";

export const SELF_REGISTRATION_ACTOR = "self-registration";

export interface NewGrant {
  subject: string;
  appSlug: string;
  role: string;
  grantedBy: string;
}

const stmts = prepareOnce((db: Database.Database) => ({
  insert: db.prepare<[string, string, string, string], GrantRow>(
    `INSERT INTO grants (subject, app_slug, role, granted_by)
     VALUES (?, ?, ?, ?)
     RETURNING *`,
  ),

  insertIfAbsent: db.prepare<[string, string, string, string], GrantRow>(
    `INSERT INTO grants (subject, app_slug, role, granted_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (subject, app_slug, role) DO NOTHING
     RETURNING *`,
  ),

  delete: db.prepare<[string, string, string]>(`DELETE FROM grants WHERE subject = ? AND app_slug = ? AND role = ?`),

  deleteForSubjectInApp: db.prepare<[string, string]>(`DELETE FROM grants WHERE subject = ? AND app_slug = ?`),

  deleteForSubject: db.prepare<[string]>(`DELETE FROM grants WHERE subject = ?`),

  forSubject: db.prepare<[string], GrantRow>(`SELECT * FROM grants WHERE subject = ? ORDER BY app_slug, role`),

  rolesInApp: db.prepare<[string, string], string>(
    `SELECT role FROM grants WHERE subject = ? AND app_slug = ? ORDER BY role`,
  ),

  forApp: db.prepare<[string], GrantRow>(`SELECT * FROM grants WHERE app_slug = ? ORDER BY role, subject`),

  exists: db.prepare<[string, string, string], number>(
    `SELECT 1 FROM grants WHERE subject = ? AND app_slug = ? AND role = ?`,
  ),
}));

export function grantRole(db: Database.Database, input: NewGrant): GrantRow {
  return requireRow(stmts(db).insert.get(input.subject, input.appSlug, input.role, input.grantedBy));
}

export function ensureGrant(db: Database.Database, input: NewGrant): GrantRow | undefined {
  return stmts(db).insertIfAbsent.get(input.subject, input.appSlug, input.role, input.grantedBy);
}

export function revokeGrant(db: Database.Database, subject: string, appSlug: string, role: string): boolean {
  return stmts(db).delete.run(subject, appSlug, role).changes === 1;
}

export function revokeAppAccess(db: Database.Database, subject: string, appSlug: string): number {
  return stmts(db).deleteForSubjectInApp.run(subject, appSlug).changes;
}

export function revokeAllGrants(db: Database.Database, subject: string): number {
  return stmts(db).deleteForSubject.run(subject).changes;
}

export function listGrantsForSubject(db: Database.Database, subject: string): GrantRow[] {
  return stmts(db).forSubject.all(subject);
}

export function listGrantsForApp(db: Database.Database, appSlug: string): GrantRow[] {
  return stmts(db).forApp.all(appSlug);
}

export function listRolesInApp(db: Database.Database, subject: string, appSlug: string): string[] {
  return stmts(db).rolesInApp.pluck().all(subject, appSlug);
}

export function hasGrant(db: Database.Database, subject: string, appSlug: string, role: string): boolean {
  return stmts(db).exists.pluck().get(subject, appSlug, role) !== undefined;
}

export function grantsBySlug(db: Database.Database, subject: string): Record<string, string[]> {
  const grouped: Record<string, string[]> = Object.create(null) as Record<string, string[]>;

  for (const grant of listGrantsForSubject(db, subject)) {
    (grouped[grant.app_slug] ??= []).push(grant.role);
  }

  return grouped;
}
