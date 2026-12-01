import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { CONFUSABLES } from "./confusables.js";
import { prepareOnce, requireRow } from "./prepared.js";

export interface UserRow {
  subject: string;
  username: string;
  username_folded: string;
  username_skeleton: string;
  password_hash: string;
  email: string | null;
  email_verified: 0 | 1;
  created_at: string;
  updated_at: string;
  disabled_at: string | null;
}

export interface NewUser {
  username: string;
  passwordHash: string;
  email?: string | null;
  subject?: string;
}

export function generateSubject(): string {
  return randomBytes(16).toString("hex");
}

export function foldUsername(username: string): string {
  return username.normalize("NFKC").toLowerCase();
}

const PROTOTYPES: ReadonlyMap<string, string> = new Map(
  CONFUSABLES.split("\n").map((line): [string, string] => {
    const [from = "", to = ""] = line.split(";");
    const codePoints = (hex: string): number[] => hex.split(" ").map((point) => Number.parseInt(point, 16));
    return [String.fromCodePoint(...codePoints(from)), String.fromCodePoint(...codePoints(to))];
  }),
);

const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;

export function usernameSkeleton(username: string): string {
  return skeleton(foldUsername(skeleton(username)));
}

function skeleton(text: string): string {
  let mapped = "";
  for (const char of text.normalize("NFD").replace(INVISIBLE, "")) {
    mapped += PROTOTYPES.get(char) ?? char;
  }
  return mapped.normalize("NFD");
}

export class UsernameLookalikeError extends Error {
  constructor() {
    super("another account's username has the same skeleton");
    this.name = "UsernameLookalikeError";
  }
}

const stmts = prepareOnce((db: Database.Database) => ({
  insert: db.prepare<
    [string, string, string, string, string, string | null, number],
    UserRow
  >(`INSERT INTO users (subject, username, username_folded, username_skeleton, password_hash, email, email_verified)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING *`),

  bySubject: db.prepare<[string], UserRow>(`SELECT * FROM users WHERE subject = ?`),

  byFolded: db.prepare<[string], UserRow>(`SELECT * FROM users WHERE username_folded = ?`),

  otherWithSkeleton: db.prepare<[string, string], number>(
    `SELECT 1 FROM users WHERE username_skeleton = ? AND subject <> ? LIMIT 1`,
  ),

  byEmail: db.prepare<[string], UserRow>(`SELECT * FROM users WHERE email = ? ORDER BY created_at, subject`),

  setPasswordHash: db.prepare<[string, string]>(
    `UPDATE users
        SET password_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE subject = ?`,
  ),

  setUsername: db.prepare<[string, string, string, string], UserRow>(
    `UPDATE users
        SET username = ?, username_folded = ?, username_skeleton = ?,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE subject = ?
      RETURNING *`,
  ),

  setEmail: db.prepare<[string | null, string]>(
    `UPDATE users
        SET email = ?, email_verified = 0,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE subject = ?`,
  ),

  markEmailVerified: db.prepare<[string, string]>(
    `UPDATE users
        SET email = ?, email_verified = 1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE subject = ?`,
  ),

  setDisabledAt: db.prepare<[string | null, string]>(
    `UPDATE users
        SET disabled_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE subject = ?`,
  ),

  delete: db.prepare<[string]>(`DELETE FROM users WHERE subject = ?`),

  list: db.prepare<[number, number], UserRow>(`SELECT * FROM users ORDER BY username_folded LIMIT ? OFFSET ?`),

  count: db.prepare<[], number>(`SELECT count(*) FROM users`),
}));

export function createUser(db: Database.Database, input: NewUser): UserRow {
  const subject = input.subject ?? generateSubject();
  const email = input.email ?? null;
  const skeleton = usernameSkeleton(input.username);

  return db.transaction((): UserRow => {
    const row = requireRow(
      stmts(db).insert.get(
        subject,
        input.username,
        foldUsername(input.username),
        skeleton,
        input.passwordHash,
        email,
        0,
      ),
    );
    refuseLookalike(db, skeleton, subject);
    return row;
  })();
}

function refuseLookalike(db: Database.Database, skeleton: string, subject: string): void {
  if (stmts(db).otherWithSkeleton.pluck().get(skeleton, subject) !== undefined) {
    throw new UsernameLookalikeError();
  }
}

export function findUserBySubject(db: Database.Database, subject: string): UserRow | undefined {
  return stmts(db).bySubject.get(subject);
}

export function findUserByUsername(db: Database.Database, username: string): UserRow | undefined {
  return stmts(db).byFolded.get(foldUsername(username));
}

export function findUsersByEmail(db: Database.Database, email: string): UserRow[] {
  return stmts(db).byEmail.all(email);
}

export function setPasswordHash(db: Database.Database, subject: string, passwordHash: string): boolean {
  return stmts(db).setPasswordHash.run(passwordHash, subject).changes === 1;
}

export function setUsername(db: Database.Database, subject: string, username: string): UserRow | undefined {
  const skeleton = usernameSkeleton(username);

  return db.transaction((): UserRow | undefined => {
    const row = stmts(db).setUsername.get(username, foldUsername(username), skeleton, subject);
    if (row !== undefined) refuseLookalike(db, skeleton, subject);
    return row;
  })();
}

export function setEmail(db: Database.Database, subject: string, email: string | null): boolean {
  return stmts(db).setEmail.run(email, subject).changes === 1;
}

export function markEmailVerified(db: Database.Database, subject: string, email: string): boolean {
  return stmts(db).markEmailVerified.run(email, subject).changes === 1;
}

export function setDisabled(db: Database.Database, subject: string, disabled: boolean): boolean {
  const at = disabled ? new Date().toISOString() : null;
  return stmts(db).setDisabledAt.run(at, subject).changes === 1;
}

export function deleteUser(db: Database.Database, subject: string): boolean {
  return stmts(db).delete.run(subject).changes === 1;
}

export function listUsers(db: Database.Database, limit = 100, offset = 0): UserRow[] {
  return stmts(db).list.all(limit, offset);
}

export function countUsers(db: Database.Database): number {
  return requireRow(stmts(db).count.pluck().get());
}
