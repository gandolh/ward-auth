import type Database from "better-sqlite3";
import { prepareOnce, requireRow } from "./prepared.js";

export interface AppRow {
  slug: string;
  name: string;
  public_registration: 0 | 1;
  baseline_role: string | null;
  created_at: string;
  updated_at: string;
  oidc_redirect_uris: string;
  oidc_post_logout_redirect_uris: string;
  oidc_jwks: string | null;
}

export interface OidcClientRegistration {
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  jwks: { keys: Record<string, unknown>[] } | null;
}

export interface NewApp {
  slug: string;
  name: string;
  publicRegistration?: boolean;
  baselineRole?: string | null;
}

const stmts = prepareOnce((db: Database.Database) => ({
  insert: db.prepare<[string, string, number, string | null], AppRow>(
    `INSERT INTO apps (slug, name, public_registration, baseline_role)
     VALUES (?, ?, ?, ?)
     RETURNING *`,
  ),

  bySlug: db.prepare<[string], AppRow>(`SELECT * FROM apps WHERE slug = ?`),

  list: db.prepare<[], AppRow>(`SELECT * FROM apps ORDER BY slug`),

  listOpen: db.prepare<[], AppRow>(`SELECT * FROM apps WHERE public_registration = 1 ORDER BY slug`),

  rename: db.prepare<[string, string]>(
    `UPDATE apps
        SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE slug = ?`,
  ),

  setRegistration: db.prepare<[number, string | null, string]>(
    `UPDATE apps
        SET public_registration = ?, baseline_role = ?,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE slug = ?`,
  ),

  delete: db.prepare<[string]>(`DELETE FROM apps WHERE slug = ?`),

  setOidcClient: db.prepare<[string, string, string | null, string]>(
    `UPDATE apps
        SET oidc_redirect_uris = ?, oidc_post_logout_redirect_uris = ?, oidc_jwks = ?,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE slug = ?`,
  ),
}));

export function createApp(db: Database.Database, input: NewApp): AppRow {
  const open = input.publicRegistration === true;
  return requireRow(stmts(db).insert.get(input.slug, input.name, open ? 1 : 0, input.baselineRole ?? null));
}

export function getApp(db: Database.Database, slug: string): AppRow | undefined {
  return stmts(db).bySlug.get(slug);
}

export function listApps(db: Database.Database): AppRow[] {
  return stmts(db).list.all();
}

export function listOpenApps(db: Database.Database): AppRow[] {
  return stmts(db).listOpen.all();
}

export function setPublicRegistration(
  db: Database.Database,
  slug: string,
  open: boolean,
  baselineRole: string | null = null,
): boolean {
  return stmts(db).setRegistration.run(open ? 1 : 0, open ? baselineRole : null, slug).changes === 1;
}

export function renameApp(db: Database.Database, slug: string, name: string): boolean {
  return stmts(db).rename.run(name, slug).changes === 1;
}

export function oidcClientOf(row: AppRow): OidcClientRegistration {
  return {
    redirectUris: JSON.parse(row.oidc_redirect_uris) as string[],
    postLogoutRedirectUris: JSON.parse(row.oidc_post_logout_redirect_uris) as string[],
    jwks: row.oidc_jwks === null ? null : (JSON.parse(row.oidc_jwks) as { keys: Record<string, unknown>[] }),
  };
}

export function setOidcClient(db: Database.Database, slug: string, client: OidcClientRegistration): boolean {
  return (
    stmts(db).setOidcClient.run(
      JSON.stringify(client.redirectUris),
      JSON.stringify(client.postLogoutRedirectUris),
      client.jwks === null ? null : JSON.stringify(client.jwks),
      slug,
    ).changes === 1
  );
}

export function deleteApp(db: Database.Database, slug: string): boolean {
  return stmts(db).delete.run(slug).changes === 1;
}
