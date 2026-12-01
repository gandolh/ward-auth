import type Database from "better-sqlite3";

import { resolveSession, type ActiveSession } from "../grants/resolve.js";
import { AccessTokenVerificationError } from "../tokens/verify.js";
import { verifyWardAccessToken } from "../tokens/service.js";
import { ACCESS_COOKIE_NAME, readCookie } from "./cookie.js";

export interface LiveAccessSession {
  subject: string;
  familyId: string;
  resolution: ActiveSession;
}

interface SessionLogger {
  debug(object: object, message: string): void;
}

export async function liveAccessSession(
  db: Database.Database,
  cookieHeader: string | string[] | undefined,
  log: SessionLogger,
): Promise<LiveAccessSession | undefined> {
  const token = readCookie(cookieHeader, ACCESS_COOKIE_NAME);
  if (token === undefined) return undefined;

  let subject: string;
  let familyId: string;
  try {
    const claims = await verifyWardAccessToken(token);
    subject = claims.sub;
    familyId = claims.sid;
  } catch (error) {
    if (!(error instanceof AccessTokenVerificationError)) throw error;
    log.debug({ err: error }, "access cookie did not verify");
    return undefined;
  }

  const resolution = resolveSession(db, subject, familyId);
  return resolution.active ? { subject, familyId, resolution } : undefined;
}
