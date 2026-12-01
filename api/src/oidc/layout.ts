/**
 * Where the provider lives, seen from both sides of the proxy.
 *
 * Caddy serves Ward with `handle_path /ward-api/*`, which strips the prefix, so
 * a browser's `https://example.com/ward-api/oidc/auth` arrives here as
 * `/oidc/auth`. `oidc-provider` builds every URL it advertises from the request
 * it is handling, so left alone it would publish `/oidc/auth` — a URL nobody
 * outside can reach. That is the bug class integrating.md rule 2 records, and
 * this module is the one place that knows both halves:
 *
 *  - the **issuer**, from `WARD_OIDC_ISSUER`, is the truth about the outside;
 *  - **`/oidc`** is the internal mount, fixed here, and the issuer must end
 *    in it (config.ts refuses one that does not);
 *  - so whatever precedes `/oidc` in the issuer's path is the stripped prefix.
 *
 * Nothing here reads a request header. The external URL is configuration, so a
 * request cannot talk the provider into advertising somebody else's host.
 */

export const OIDC_INTERNAL_PREFIX = "/oidc";

export const INTERACTION_INTERNAL_PREFIX = "/refresh/oidc";

export interface OidcLayout {
  readonly issuer: string;
  readonly origin: string;
  readonly host: string;
  readonly protocol: "https" | "http";
  readonly strippedPrefix: string;
  readonly issuerPath: string;
  readonly loginUrl: string;
}

export function oidcLayout(issuer: string, uiUrl: string): OidcLayout {
  const url = new URL(issuer);
  const issuerPath = url.pathname.replace(/\/+$/, "");
  if (!issuerPath.endsWith(OIDC_INTERNAL_PREFIX)) {
    throw new Error(`WARD_OIDC_ISSUER must end in ${OIDC_INTERNAL_PREFIX}: ${issuer}`);
  }
  return Object.freeze({
    issuer,
    origin: url.origin,
    host: url.host,
    protocol: url.protocol === "https:" ? "https" : "http",
    strippedPrefix: issuerPath.slice(0, -OIDC_INTERNAL_PREFIX.length),
    issuerPath,
    loginUrl: `${uiUrl.replace(/\/+$/, "")}/login`,
  });
}

export function interactionUrl(layout: OidcLayout, uid: string): string {
  return `${layout.origin}${layout.strippedPrefix}${INTERACTION_INTERNAL_PREFIX}/${encodeURIComponent(uid)}`;
}

export function loginUrlFor(layout: OidcLayout, uid: string): string {
  return `${layout.loginUrl}?oidc=${encodeURIComponent(uid)}`;
}

export function chooserUrlFor(layout: OidcLayout, uid: string): string {
  return `${loginUrlFor(layout, uid)}&choose=1`;
}
