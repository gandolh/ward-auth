import { ACCESS_TOKEN_TTL_SECONDS } from "../tokens/claims.js";

export const ACCESS_COOKIE_NAME = "ward_session";

export const REFRESH_COOKIE_NAME = "ward_refresh";

export const ACCESS_COOKIE_PATH = "/ward-api";

export const LEGACY_ACCESS_COOKIE_PATH = "/";

export const REFRESH_COOKIE_PATH = "/ward-api/refresh";

export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export const ACCESS_COOKIE_MAX_AGE_SECONDS = ACCESS_TOKEN_TTL_SECONDS;

export interface CookieOptions {
  name: string;
  value: string;
  path: string;
  maxAgeSeconds?: number;
  secure: boolean;
}

/**
 * A cookie name must be an RFC 6265 token and a value must avoid the separator
 * set. Both of Ward's values are already safe — a compact JWS is
 * base64url-with-dots and a refresh token is hex — so this exists to make a
 * future value that *is not* safe fail loudly here rather than emit a header
 * that a browser silently truncates at the first stray character.
 */
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const COOKIE_VALUE_PATTERN = /^[!#-+\--:<-[\]-~]*$/;

export function serializeCookie(options: CookieOptions): string {
  if (!COOKIE_NAME_PATTERN.test(options.name)) {
    throw new TypeError(`serializeCookie: unsafe cookie name ${JSON.stringify(options.name)}`);
  }
  if (!COOKIE_VALUE_PATTERN.test(options.value)) {
    throw new TypeError(`serializeCookie: unsafe cookie value for ${options.name}`);
  }

  const parts = [`${options.name}=${options.value}`, `Path=${options.path}`, "HttpOnly", "SameSite=Lax"];

  if (options.secure) parts.push("Secure");

  if (options.maxAgeSeconds !== undefined) {
    parts.push(`Max-Age=${Math.trunc(options.maxAgeSeconds)}`);
  }

  return parts.join("; ");
}

export function sessionCookies(params: {
  accessToken: string;
  refreshToken: string;
  secure: boolean;
  refreshMaxAgeSeconds?: number;
}): [string, string, string] {
  return [
    serializeCookie({
      name: ACCESS_COOKIE_NAME,
      value: params.accessToken,
      path: ACCESS_COOKIE_PATH,
      maxAgeSeconds: ACCESS_COOKIE_MAX_AGE_SECONDS,
      secure: params.secure,
    }),
    serializeCookie({
      name: REFRESH_COOKIE_NAME,
      value: params.refreshToken,
      path: REFRESH_COOKIE_PATH,
      maxAgeSeconds: params.refreshMaxAgeSeconds ?? REFRESH_TOKEN_TTL_SECONDS,
      secure: params.secure,
    }),
    clearCookie(ACCESS_COOKIE_NAME, LEGACY_ACCESS_COOKIE_PATH, params.secure),
  ];
}

/**
 * The `Set-Cookie` values that destroy a session: both cookies, plus the
 * legacy `Path=/` access cookie a browser may still hold.
 *
 * **`Path` and `Secure` must match what was set**, or the browser treats these
 * as two *different* cookies and leaves the originals in place — the classic
 * "logout doesn't log out" bug. That is why this takes `secure` rather than
 * omitting it: a cleared cookie emitted without `Secure` where the original had
 * it can be shadowed rather than replaced.
 *
 * Both an empty value and `Max-Age=0` are sent, plus a 1970 `Expires` for the
 * benefit of anything that ignores `Max-Age`.
 */
export function clearedSessionCookies(params: { secure: boolean }): [string, string, string] {
  return [
    clearCookie(ACCESS_COOKIE_NAME, ACCESS_COOKIE_PATH, params.secure),
    clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH, params.secure),
    clearCookie(ACCESS_COOKIE_NAME, LEGACY_ACCESS_COOKIE_PATH, params.secure),
  ];
}

function clearCookie(name: string, path: string, secure: boolean): string {
  return `${serializeCookie({ name, value: "", path, maxAgeSeconds: 0, secure })}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

export function readCookies(header: string | string[] | undefined, name: string): string[] {
  if (header === undefined) return [];

  const flat = Array.isArray(header) ? header.join("; ") : header;
  const values: string[] = [];

  for (const pair of flat.split(";")) {
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    if (pair.slice(0, eq).trim() !== name) continue;

    const value = pair.slice(eq + 1).trim();
    if (value.length > 0) values.push(value);
  }

  return values;
}

export function readCookie(header: string | string[] | undefined, name: string): string | undefined {
  const values = readCookies(header, name);
  return values.length === 1 ? values[0] : undefined;
}

export function secureCookiesFor(publicOrigin: string): boolean {
  let url: URL;
  try {
    url = new URL(publicOrigin);
  } catch {
    return true;
  }

  if (url.protocol !== "http:") return true;

  const host = url.hostname.toLowerCase();
  const isLoopback =
    host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1" || host.startsWith("127.");

  return !isLoopback;
}

let secureCookiesPromise: Promise<boolean> | undefined;

export async function wardSecureCookies(): Promise<boolean> {
  secureCookiesPromise ??= (async () => {
    const { WARD_PUBLIC_ORIGIN } = await import("../config.js");
    return secureCookiesFor(WARD_PUBLIC_ORIGIN);
  })();
  return secureCookiesPromise;
}

export function resetCookieConfigForTests(): void {
  secureCookiesPromise = undefined;
}
