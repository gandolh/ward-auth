import { createHash, randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { prepareOnce, requireRow } from "./prepared.js";

export type VerificationPurpose = "email_verify" | "password_reset";

export interface VerificationTokenRow {
  id: string;
  subject: string;
  purpose: VerificationPurpose;
  email: string;
  token_hash: string;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

export interface NewVerificationToken {
  subject: string;
  purpose: VerificationPurpose;
  email: string;
  tokenHash: string;
  expiresAt: string;
}

export function generateVerificationToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashVerificationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

const stmts = prepareOnce((db: Database.Database) => ({
  insert: db.prepare<
    [string, string, string, string, string, string],
    VerificationTokenRow
  >(`INSERT INTO verification_tokens (id, subject, purpose, email, token_hash, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)
     RETURNING *`),

  byHash: db.prepare<[string], VerificationTokenRow>(`SELECT * FROM verification_tokens WHERE token_hash = ?`),

  consume: db.prepare<[string, string, string], VerificationTokenRow>(
    `UPDATE verification_tokens
        SET consumed_at = ?
      WHERE token_hash = ?
        AND consumed_at IS NULL
        AND expires_at > ?
      RETURNING *`,
  ),

  forSubject: db.prepare<[string, string], VerificationTokenRow>(
    `SELECT * FROM verification_tokens
      WHERE subject = ? AND purpose = ?
      ORDER BY created_at DESC`,
  ),

  deleteForSubject: db.prepare<[string, string]>(`DELETE FROM verification_tokens WHERE subject = ? AND purpose = ?`),

  deleteExpired: db.prepare<[string]>(`DELETE FROM verification_tokens WHERE expires_at <= ?`),
}));

export function insertVerificationToken(db: Database.Database, input: NewVerificationToken): VerificationTokenRow {
  return requireRow(
    stmts(db).insert.get(
      randomBytes(16).toString("hex"),
      input.subject,
      input.purpose,
      input.email,
      input.tokenHash,
      input.expiresAt,
    ),
  );
}

export function findVerificationToken(db: Database.Database, tokenHash: string): VerificationTokenRow | undefined {
  return stmts(db).byHash.get(tokenHash);
}

export function consumeVerificationToken(
  db: Database.Database,
  tokenHash: string,
  now: string = new Date().toISOString(),
): VerificationTokenRow | undefined {
  return stmts(db).consume.get(now, tokenHash, now);
}

export function listVerificationTokens(
  db: Database.Database,
  subject: string,
  purpose: VerificationPurpose,
): VerificationTokenRow[] {
  return stmts(db).forSubject.all(subject, purpose);
}

export function deleteVerificationTokens(db: Database.Database, subject: string, purpose: VerificationPurpose): number {
  return stmts(db).deleteForSubject.run(subject, purpose).changes;
}

export function deleteExpiredVerificationTokens(db: Database.Database, now: string = new Date().toISOString()): number {
  return stmts(db).deleteExpired.run(now).changes;
}
