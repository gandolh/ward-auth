import { createHash, randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { prepareOnce, requireRow } from "./prepared.js";

export interface RefreshTokenRow {
  token_hash: string;
  subject: string;
  family_id: string;
  issued_at: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  revoked_reason: RevokedReason | null;
}

export type RevokedReason = "rotated" | "logout" | "reuse_detected" | "admin" | "expired";

export interface NewRefreshToken {
  tokenHash: string;
  subject: string;
  familyId: string;
  expiresAt: string;
}

export function generateRefreshToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function newFamilyId(): string {
  return randomBytes(16).toString("hex");
}

const stmts = prepareOnce((db: Database.Database) => ({
  insert: db.prepare<[string, string, string, string], RefreshTokenRow>(
    `INSERT INTO refresh_tokens (token_hash, subject, family_id, expires_at)
     VALUES (?, ?, ?, ?)
     RETURNING *`,
  ),

  byHash: db.prepare<[string], RefreshTokenRow>(`SELECT * FROM refresh_tokens WHERE token_hash = ?`),

  claim: db.prepare<[string, string, string], RefreshTokenRow>(
    `UPDATE refresh_tokens
        SET used_at = ?
      WHERE token_hash = ?
        AND used_at IS NULL
        AND revoked_at IS NULL
        AND expires_at > ?
      RETURNING *`,
  ),

  revokeOne: db.prepare<[string, string, string]>(
    `UPDATE refresh_tokens
        SET revoked_at = ?, revoked_reason = ?
      WHERE token_hash = ? AND revoked_at IS NULL`,
  ),

  revokeFamily: db.prepare<[string, string, string]>(
    `UPDATE refresh_tokens
        SET revoked_at = ?, revoked_reason = ?
      WHERE family_id = ? AND revoked_at IS NULL`,
  ),

  revokeSubject: db.prepare<[string, string, string]>(
    `UPDATE refresh_tokens
        SET revoked_at = ?, revoked_reason = ?
      WHERE subject = ? AND revoked_at IS NULL`,
  ),

  revokeSubjectExceptFamily: db.prepare<[string, string, string, string]>(
    `UPDATE refresh_tokens
        SET revoked_at = ?, revoked_reason = ?
      WHERE subject = ? AND family_id <> ? AND revoked_at IS NULL`,
  ),

  liveForSubject: db.prepare<[string, string], RefreshTokenRow>(
    `SELECT * FROM refresh_tokens
      WHERE subject = ? AND revoked_at IS NULL AND expires_at > ?
      ORDER BY issued_at DESC`,
  ),

  familyMembers: db.prepare<[string], RefreshTokenRow>(
    `SELECT * FROM refresh_tokens WHERE family_id = ? ORDER BY issued_at`,
  ),

  deleteExpired: db.prepare<[string]>(`DELETE FROM refresh_tokens WHERE expires_at <= ?`),
}));

export function insertRefreshToken(db: Database.Database, input: NewRefreshToken): RefreshTokenRow {
  return requireRow(stmts(db).insert.get(input.tokenHash, input.subject, input.familyId, input.expiresAt));
}

export function findRefreshToken(db: Database.Database, tokenHash: string): RefreshTokenRow | undefined {
  return stmts(db).byHash.get(tokenHash);
}

export function claimRefreshToken(
  db: Database.Database,
  tokenHash: string,
  now: string = new Date().toISOString(),
): RefreshTokenRow | undefined {
  return stmts(db).claim.get(now, tokenHash, now);
}

export function revokeRefreshToken(
  db: Database.Database,
  tokenHash: string,
  reason: RevokedReason,
  now: string = new Date().toISOString(),
): boolean {
  return stmts(db).revokeOne.run(now, reason, tokenHash).changes === 1;
}

export function revokeFamily(
  db: Database.Database,
  familyId: string,
  reason: RevokedReason,
  now: string = new Date().toISOString(),
): number {
  return stmts(db).revokeFamily.run(now, reason, familyId).changes;
}

export function revokeAllForSubject(
  db: Database.Database,
  subject: string,
  reason: RevokedReason,
  now: string = new Date().toISOString(),
): number {
  return stmts(db).revokeSubject.run(now, reason, subject).changes;
}

export function revokeAllForSubjectExceptFamily(
  db: Database.Database,
  subject: string,
  familyId: string,
  reason: RevokedReason,
  now: string = new Date().toISOString(),
): number {
  return stmts(db).revokeSubjectExceptFamily.run(now, reason, subject, familyId).changes;
}

export function listLiveTokensForSubject(
  db: Database.Database,
  subject: string,
  now: string = new Date().toISOString(),
): RefreshTokenRow[] {
  return stmts(db).liveForSubject.all(subject, now);
}

export function listFamily(db: Database.Database, familyId: string): RefreshTokenRow[] {
  return stmts(db).familyMembers.all(familyId);
}

export function deleteExpiredRefreshTokens(db: Database.Database, now: string = new Date().toISOString()): number {
  return stmts(db).deleteExpired.run(now).changes;
}
