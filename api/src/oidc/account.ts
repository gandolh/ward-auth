import type Database from "better-sqlite3";
import type { Account, FindAccount, KoaContextWithOIDC } from "oidc-provider";

import { hashRefreshToken, findRefreshToken, listFamily } from "../db/refresh-tokens.js";
import { listRolesInApp } from "../db/grants.js";
import { findUserBySubject, type UserRow } from "../db/users.js";
import { hasLiveFamily } from "../grants/resolve.js";
import { epochNow } from "./adapter.js";
import { findAuthorization } from "./authorizations.js";

export interface WardBrowserSession {
  subject: string;
  familyId: string;
  user: UserRow;
  authTime: number;
}

export function wardSessionFor(
  db: Database.Database,
  presented: string | undefined,
  now: Date = new Date(),
): WardBrowserSession | undefined {
  if (presented === undefined || presented.length === 0) return undefined;
  const row = findRefreshToken(db, hashRefreshToken(presented));
  if (row === undefined || row.revoked_at !== null) return undefined;
  if (row.expires_at <= now.toISOString()) return undefined;

  const user = findUserBySubject(db, row.subject);
  if (user === undefined) return undefined;

  const born = listFamily(db, row.family_id)[0]?.issued_at ?? row.issued_at;
  return {
    subject: row.subject,
    familyId: row.family_id,
    user,
    authTime: Math.floor(Date.parse(born) / 1000),
  };
}

export function wardRole(db: Database.Database, subject: string, clientId: string): string | undefined {
  return listRolesInApp(db, subject, clientId)[0];
}

export function wardFindAccount(db: Database.Database): FindAccount {
  return async (_ctx: KoaContextWithOIDC, sub: string, token?: { grantId?: string }): Promise<Account | undefined> => {
    const user = findUserBySubject(db, sub);
    if (user === undefined || user.disabled_at !== null) return undefined;

    if (token === undefined) {
      return { accountId: sub, claims: () => ({ sub }) };
    }

    const authorization =
      typeof token.grantId === "string" ? findAuthorization(db, token.grantId, epochNow()) : undefined;
    if (authorization === undefined || authorization.subject !== sub) return undefined;
    if (!hasLiveFamily(db, authorization.family_id, sub)) return undefined;

    const roles = listRolesInApp(db, sub, authorization.client_id);
    const [first] = roles;
    if (first === undefined) return undefined;
    const role = roles.includes(authorization.role) ? authorization.role : first;

    return {
      accountId: sub,
      claims: () => ({
        sub,
        preferred_username: user.username,
        ward_sid: authorization.family_id,
        ward_role: role,
      }),
    };
  };
}
