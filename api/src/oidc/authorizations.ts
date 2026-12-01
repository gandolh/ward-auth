import type Database from "better-sqlite3";

import { prepareOnce } from "../db/prepared.js";

export interface OidcAuthorizationRow {
  grant_id: string;
  client_id: string;
  subject: string;
  family_id: string;
  role: string;
  expires_at: number;
}

const stmts = prepareOnce((db: Database.Database) => ({
  insert: db.prepare<[string, string, string, string, string, number]>(
    `INSERT INTO oidc_authorizations (grant_id, client_id, subject, family_id, role, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ),
  byGrant: db.prepare<[string, number], OidcAuthorizationRow>(
    `SELECT * FROM oidc_authorizations WHERE grant_id = ? AND expires_at > ?`,
  ),
}));

export function recordAuthorization(
  db: Database.Database,
  input: {
    grantId: string;
    clientId: string;
    subject: string;
    familyId: string;
    role: string;
    expiresAt: number;
  },
): void {
  stmts(db).insert.run(input.grantId, input.clientId, input.subject, input.familyId, input.role, input.expiresAt);
}

export function findAuthorization(
  db: Database.Database,
  grantId: string,
  now: number,
): OidcAuthorizationRow | undefined {
  return stmts(db).byGrant.get(grantId, now);
}
