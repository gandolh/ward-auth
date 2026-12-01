import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { readCookie, readCookies, wardSecureCookies } from "./cookie.js";

export const CONSOLE_COOKIE_NAME = "ward_console";

export const CONSOLE_COOKIE_PATH = "/ward-api/console";

export const CONSOLE_SESSION_IDLE_TIMEOUT_SECONDS = 15 * 60;

export const CONSOLE_SESSION_ABSOLUTE_LIFETIME_SECONDS = 4 * 60 * 60;

const MAX_CONSOLE_SESSIONS = 16;

export interface ConsoleSession {
  id: string;
  createdAt: Date;
  lastSeenAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

export interface OpenedConsoleSession {
  token: string;
  session: ConsoleSession;
}

interface StoredSession {
  id: string;
  createdAt: number;
  lastSeenAt: number;
  absoluteDeadline: number;
}

const sessions = new Map<string, StoredSession>();

const COMPARISON_KEY = randomBytes(32);

function fingerprint(value: string): Buffer {
  return createHmac("sha256", COMPARISON_KEY).update(value, "utf8").digest();
}

function fingerprintsMatch(presented: string, expected: string): boolean {
  return timingSafeEqual(fingerprint(presented), fingerprint(expected));
}

function tokenDigest(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function checkSuperuserCredentials(username: string, password: string): Promise<boolean> {
  const { WARD_ADMIN_USERNAME, WARD_ADMIN_PASSWORD } = await import("../config.js");

  const usernameMatches = fingerprintsMatch(username, WARD_ADMIN_USERNAME);
  const passwordMatches = fingerprintsMatch(password, WARD_ADMIN_PASSWORD);

  return (Number(usernameMatches) & Number(passwordMatches)) === 1;
}

export async function consoleCookieSecure(): Promise<boolean> {
  return wardSecureCookies();
}

function view(stored: StoredSession): ConsoleSession {
  const idleExpiresAt = Math.min(
    stored.lastSeenAt + CONSOLE_SESSION_IDLE_TIMEOUT_SECONDS * 1000,
    stored.absoluteDeadline,
  );

  return {
    id: stored.id,
    createdAt: new Date(stored.createdAt),
    lastSeenAt: new Date(stored.lastSeenAt),
    idleExpiresAt: new Date(idleExpiresAt),
    absoluteExpiresAt: new Date(stored.absoluteDeadline),
  };
}

function expired(stored: StoredSession, now: number): boolean {
  return now >= stored.absoluteDeadline || now - stored.lastSeenAt >= CONSOLE_SESSION_IDLE_TIMEOUT_SECONDS * 1000;
}

function prune(now: number): void {
  for (const [digest, stored] of sessions) {
    if (expired(stored, now)) sessions.delete(digest);
  }
}

export function openConsoleSession(): OpenedConsoleSession {
  const now = Date.now();
  prune(now);

  while (sessions.size >= MAX_CONSOLE_SESSIONS) {
    let oldestDigest: string | undefined;
    let oldestSeen = Infinity;
    for (const [digest, stored] of sessions) {
      if (stored.lastSeenAt < oldestSeen) {
        oldestSeen = stored.lastSeenAt;
        oldestDigest = digest;
      }
    }
    if (oldestDigest === undefined) break;
    sessions.delete(oldestDigest);
  }

  const token = `wcs_${randomBytes(32).toString("base64url")}`;
  const stored: StoredSession = {
    id: randomBytes(16).toString("hex"),
    createdAt: now,
    lastSeenAt: now,
    absoluteDeadline: now + CONSOLE_SESSION_ABSOLUTE_LIFETIME_SECONDS * 1000,
  };
  sessions.set(tokenDigest(token), stored);

  return { token, session: view(stored) };
}

export function resolveConsoleSession(token: string): ConsoleSession | undefined {
  const now = Date.now();
  const digest = tokenDigest(token);
  const stored = sessions.get(digest);

  if (stored === undefined) return undefined;
  if (expired(stored, now)) {
    sessions.delete(digest);
    return undefined;
  }

  stored.lastSeenAt = now;
  return view(stored);
}

export function closeConsoleSession(token: string): ConsoleSession | undefined {
  const digest = tokenDigest(token);
  const stored = sessions.get(digest);
  if (stored === undefined) return undefined;
  sessions.delete(digest);
  return view(stored);
}

export function activeConsoleSessionCount(): number {
  prune(Date.now());
  return sessions.size;
}

export function resetConsoleSessionsForTests(): void {
  sessions.clear();
}

export function readConsoleCookie(cookieHeader: string | undefined): string | undefined {
  const raw = readCookie(cookieHeader, CONSOLE_COOKIE_NAME);
  return raw === undefined ? undefined : decodeConsoleValue(raw);
}

export function readConsoleCookies(cookieHeader: string | undefined): string[] {
  const values: string[] = [];
  for (const raw of readCookies(cookieHeader, CONSOLE_COOKIE_NAME)) {
    const value = decodeConsoleValue(raw);
    if (value !== undefined) values.push(value);
  }
  return values;
}

function decodeConsoleValue(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

function attributes(secure: boolean): string {
  return [`Path=${CONSOLE_COOKIE_PATH}`, "HttpOnly", "SameSite=Strict", ...(secure ? ["Secure"] : [])].join("; ");
}

export function consoleSessionSetCookie(token: string, options: { secure: boolean }): string {
  return `${CONSOLE_COOKIE_NAME}=${encodeURIComponent(token)}; ${attributes(options.secure)}`;
}

export function consoleSessionClearCookie(options: { secure: boolean }): string {
  return `${CONSOLE_COOKIE_NAME}=; ${attributes(options.secure)}; Max-Age=0`;
}
