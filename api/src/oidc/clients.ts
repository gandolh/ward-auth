import { isIP } from "node:net";

import { calculateJwkThumbprint } from "jose";

import { oidcClientOf, type AppRow, type OidcClientRegistration } from "../db/apps.js";

export const CLIENT_ALG = "EdDSA";

/**
 * The `alg` values a client assertion may carry. Both name the same thing — an
 * Ed25519 signature — and the ecosystem is mid-rename: RFC 8037's `EdDSA` is
 * what jose and most libraries emit, while `openid-client` 6 (through
 * oauth4webapi) signs with the fully-specified `Ed25519`. Accepting only one
 * would make every token request from the other `invalid_client`. Stored
 * client keys therefore carry no `alg` of their own, which would otherwise pin
 * them to one name.
 */
export const CLIENT_ASSERTION_ALGS: ("EdDSA" | "Ed25519")[] = ["EdDSA", "Ed25519"];

export const MAX_URIS = 10;
export const MAX_URI_LENGTH = 512;
export const MAX_CLIENT_KEYS = 4;

export function clientMetadataFor(row: AppRow): Record<string, unknown> | undefined {
  const client = oidcClientOf(row);
  if (client.redirectUris.length === 0 || client.jwks === null || client.jwks.keys.length === 0) {
    return undefined;
  }
  return {
    client_id: row.slug,
    client_name: row.name,
    application_type: "web",
    redirect_uris: client.redirectUris,
    post_logout_redirect_uris: client.postLogoutRedirectUris,
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "private_key_jwt",
    id_token_signed_response_alg: CLIENT_ALG,
    jwks: client.jwks,
  };
}

export type ClientRegistrationError =
  "invalid_redirect_uri" | "invalid_post_logout_redirect_uri" | "invalid_client_key" | "private_key_not_public";

export function validRedirectUris(value: readonly string[]): boolean {
  if (value.length > MAX_URIS) return false;
  return value.every((uri) => {
    if (uri.length === 0 || uri.length > MAX_URI_LENGTH) return false;
    let url: URL;
    try {
      url = new URL(uri);
    } catch {
      return false;
    }
    if (url.hash !== "" || uri.includes("#")) return false;
    if (url.username !== "" || url.password !== "") return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && isLoopback(url.hostname);
  });
}

function isLoopback(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  return isIP(hostname) === 4 && hostname.split(".")[0] === "127";
}

export async function parseClientJwks(
  input: unknown,
): Promise<{ keys: Record<string, unknown>[] } | ClientRegistrationError> {
  const candidates: unknown[] =
    typeof input === "object" && input !== null && Array.isArray((input as { keys?: unknown }).keys)
      ? (input as { keys: unknown[] }).keys
      : [input];

  if (candidates.length === 0 || candidates.length > MAX_CLIENT_KEYS) return "invalid_client_key";

  const keys: Record<string, unknown>[] = [];
  const kids = new Set<string>();
  for (const candidate of candidates) {
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
      return "invalid_client_key";
    }
    const jwk = candidate as Record<string, unknown>;
    if ("d" in jwk) return "private_key_not_public";
    if (jwk["kty"] !== "OKP" || jwk["crv"] !== "Ed25519") return "invalid_client_key";
    const x = jwk["x"];
    if (typeof x !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(x)) return "invalid_client_key";
    if (jwk["alg"] !== undefined && !(CLIENT_ASSERTION_ALGS as string[]).includes(String(jwk["alg"]))) {
      return "invalid_client_key";
    }
    if (jwk["use"] !== undefined && jwk["use"] !== "sig") return "invalid_client_key";

    let kid = jwk["kid"];
    if (kid === undefined) {
      kid = await calculateJwkThumbprint({ kty: "OKP", crv: "Ed25519", x });
    }
    if (typeof kid !== "string" || kid.length === 0 || kid.length > 128 || kids.has(kid)) {
      return "invalid_client_key";
    }
    kids.add(kid);
    keys.push({ kty: "OKP", crv: "Ed25519", x, kid, use: "sig" });
  }
  return { keys };
}

export async function parseClientRegistration(body: {
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  jwks: unknown;
}): Promise<OidcClientRegistration | ClientRegistrationError> {
  if (!validRedirectUris(body.redirectUris)) return "invalid_redirect_uri";
  if (!validRedirectUris(body.postLogoutRedirectUris)) return "invalid_post_logout_redirect_uri";

  let jwks: OidcClientRegistration["jwks"] = null;
  if (body.jwks !== null && body.jwks !== undefined) {
    const parsed = await parseClientJwks(body.jwks);
    if (typeof parsed === "string") return parsed;
    jwks = parsed;
  }

  return {
    redirectUris: [...new Set(body.redirectUris)],
    postLogoutRedirectUris: [...new Set(body.postLogoutRedirectUris)],
    jwks,
  };
}
