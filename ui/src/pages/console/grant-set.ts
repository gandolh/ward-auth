import type { GrantView } from "../../console-api.js";

export interface AppRoleSet {
  appSlug: string;
  roles: string[];
  grants: GrantView[];
}

export function groupGrantsByApp(grants: GrantView[]): AppRoleSet[] {
  const byApp = new Map<string, GrantView[]>();
  for (const grant of grants) {
    const existing = byApp.get(grant.appSlug);
    if (existing === undefined) byApp.set(grant.appSlug, [grant]);
    else existing.push(grant);
  }

  return [...byApp.entries()]
    .map(([appSlug, rows]) => ({
      appSlug,
      roles: rows.map((row) => row.role).sort(compareOpaque),
      grants: [...rows].sort((a, b) => compareOpaque(a.role, b.role)),
    }))
    .sort((a, b) => compareOpaque(a.appSlug, b.appSlug));
}

function compareOpaque(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function roleSuggestions(grants: GrantView[], limit = 12): string[] {
  const counts = new Map<string, number>();
  for (const grant of grants) {
    counts.set(grant.role, (counts.get(grant.role) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || compareOpaque(a[0], b[0]))
    .slice(0, limit)
    .map(([role]) => role);
}

export function appsWithoutGrants(appSlugs: string[], grants: GrantView[]): string[] {
  const held = new Set(grants.map((grant) => grant.appSlug));
  return appSlugs.filter((slug) => !held.has(slug));
}

export function describeGrantWrite(role: string, appSlug: string, created: boolean): string {
  return created
    ? `Granted ${role} in ${appSlug}.`
    : `${role} in ${appSlug} was already held. Nothing changed and no audit row was written.`;
}

export function describeGrantRevoke(appSlug: string, removed: number, roles: string[]): string {
  if (removed === 0) {
    return `No roles held in ${appSlug}. Nothing changed and no audit row was written.`;
  }
  if (removed === 1) return `Revoked ${roles[0] ?? "one role"} in ${appSlug}.`;
  return `Revoked ${String(removed)} roles in ${appSlug}: ${roles.join(", ")}.`;
}
