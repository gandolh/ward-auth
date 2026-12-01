import type Database from "better-sqlite3";
import { z } from "zod";

import { getDb } from "../../db/connection.js";
import { oidcClientOf, type AppRow } from "../../db/apps.js";
import type { GrantRow } from "../../db/grants.js";
import type { UserRow } from "../../db/users.js";

export interface AdminRoutesOptions {
  db?: Database.Database;
}

export function databaseResolver(options: AdminRoutesOptions): () => Promise<Database.Database> {
  return async () => options.db ?? (await getDb());
}

/**
 * The `code` better-sqlite3 puts on a constraint failure, or `undefined` for
 * anything that is not one.
 *
 * Matched on `code` rather than on the message. The messages name columns —
 * `UNIQUE constraint failed: users.username_folded` — and a route that branches
 * on that string both leaks the schema when it echoes it and breaks silently the
 * next time a migration renames anything.
 */
function constraintCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const code: unknown = (error as { code?: unknown }).code;
  return typeof code === "string" && code.startsWith("SQLITE_CONSTRAINT_") ? code : undefined;
}

export function isUniqueViolation(error: unknown): boolean {
  const code = constraintCode(error);
  return code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY";
}

export function isCheckViolation(error: unknown): boolean {
  return constraintCode(error) === "SQLITE_CONSTRAINT_CHECK";
}

export function isForeignKeyViolation(error: unknown): boolean {
  return constraintCode(error) === "SQLITE_CONSTRAINT_FOREIGNKEY";
}

export interface AppView {
  slug: string;
  name: string;
  publicRegistration: boolean;
  baselineRole: string | null;
  createdAt: string;
  updatedAt: string;
  oidc: {
    redirectUris: string[];
    postLogoutRedirectUris: string[];
    jwks: { keys: Record<string, unknown>[] } | null;
  };
}

export const appViewSchema = z.object({
  slug: z.string(),
  name: z.string(),
  publicRegistration: z.boolean(),
  baselineRole: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  oidc: z.object({
    redirectUris: z.array(z.string()),
    postLogoutRedirectUris: z.array(z.string()),
    jwks: z.object({ keys: z.array(z.record(z.string(), z.unknown())) }).nullable(),
  }),
});

export function appView(row: AppRow): AppView {
  return {
    slug: row.slug,
    name: row.name,
    publicRegistration: row.public_registration === 1,
    baselineRole: row.baseline_role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    oidc: oidcClientOf(row),
  };
}

export interface AccountView {
  subject: string;
  username: string;
  email: string | null;
  emailVerified: boolean;
  disabled: boolean;
  disabledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const accountViewSchema = z.object({
  subject: z.string(),
  username: z.string(),
  email: z.string().nullable(),
  emailVerified: z.boolean(),
  disabled: z.boolean(),
  disabledAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export function accountView(row: UserRow): AccountView {
  return {
    subject: row.subject,
    username: row.username,
    email: row.email,
    emailVerified: row.email_verified === 1,
    disabled: row.disabled_at !== null,
    disabledAt: row.disabled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface GrantView {
  subject: string;
  appSlug: string;
  role: string;
  grantedAt: string;
  grantedBy: string;
}

export const grantViewSchema = z.object({
  subject: z.string(),
  appSlug: z.string(),
  role: z.string(),
  grantedAt: z.string(),
  grantedBy: z.string(),
});

export function grantView(row: GrantRow): GrantView {
  return {
    subject: row.subject,
    appSlug: row.app_slug,
    role: row.role,
    grantedAt: row.granted_at,
    grantedBy: row.granted_by,
  };
}

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
