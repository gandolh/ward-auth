import type Database from "better-sqlite3";
import { grantsBySlug } from "../db/grants.js";
import { listFamily, listLiveTokensForSubject } from "../db/refresh-tokens.js";
import { findUserBySubject } from "../db/users.js";

export type GrantsByApp = Record<string, string[]>;

export interface ActiveSession {
  readonly active: true;
  readonly subject: string;
  readonly username: string;
  readonly grants: GrantsByApp;
}

export interface InactiveSession {
  readonly active: false;
}

export type SessionResolution = ActiveSession | InactiveSession;

export const INACTIVE: InactiveSession = Object.freeze({ active: false });

export function hasLiveSession(
  db: Database.Database,
  subject: string,
  now: string = new Date().toISOString(),
): boolean {
  return listLiveTokensForSubject(db, subject, now).length > 0;
}

export function hasLiveFamily(
  db: Database.Database,
  familyId: string,
  subject: string,
  now: string = new Date().toISOString(),
): boolean {
  return listFamily(db, familyId).some(
    (row) => row.subject === subject && row.revoked_at === null && row.expires_at > now,
  );
}

export function resolveSession(
  db: Database.Database,
  subject: string,
  sessionId: string,
  now: string = new Date().toISOString(),
): SessionResolution {
  const user = findUserBySubject(db, subject);

  if (user === undefined) return INACTIVE;

  if (user.disabled_at !== null) return INACTIVE;

  if (!hasLiveFamily(db, sessionId, subject, now)) return INACTIVE;

  return {
    active: true,
    subject: user.subject,
    username: user.username,
    grants: grantsBySlug(db, subject),
  };
}
