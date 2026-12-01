import { randomBytes, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";

import { recordAudit } from "../db/audit-log.js";
import { findUserBySubject, markEmailVerified } from "../db/users.js";
import {
  consumeVerificationToken,
  deleteVerificationTokens,
  findVerificationToken,
  generateVerificationToken,
  hashVerificationToken,
  insertVerificationToken,
  type VerificationTokenRow,
} from "../db/verification-tokens.js";

export const EMAIL_VERIFICATION_TTL_HOURS = 24;
export const EMAIL_VERIFICATION_TTL_SECONDS = EMAIL_VERIFICATION_TTL_HOURS * 60 * 60;

export interface IssuedVerification {
  token: string;
  row: VerificationTokenRow;
}

export function issueEmailVerification(
  db: Database.Database,
  params: { subject: string; email: string; now?: Date },
): IssuedVerification {
  const now = params.now ?? new Date();
  const expiresAt = new Date(now.getTime() + EMAIL_VERIFICATION_TTL_SECONDS * 1000).toISOString();
  const token = generateVerificationToken();

  const row = db.transaction((): VerificationTokenRow => {
    deleteVerificationTokens(db, params.subject, "email_verify");
    return insertVerificationToken(db, {
      subject: params.subject,
      purpose: "email_verify",
      email: params.email,
      tokenHash: hashVerificationToken(token),
      expiresAt,
    });
  })();

  return { token, row };
}

export type VerificationOutcome =
  | { status: "verified"; subject: string; username: string; email: string }
  | { status: "expired" }
  | { status: "invalid" };

const ABSENT_TOKEN_HASH = randomBytes(32).toString("hex");

export function consumeEmailVerification(
  db: Database.Database,
  presented: string,
  now: Date = new Date(),
): VerificationOutcome {
  const presentedHash = hashVerificationToken(presented);
  const row = findVerificationToken(db, presentedHash);

  if (!hashesMatch(presentedHash, row?.token_hash ?? ABSENT_TOKEN_HASH)) {
    return { status: "invalid" };
  }
  if (row === undefined) return { status: "invalid" };

  if (row.purpose !== "email_verify") return { status: "invalid" };
  if (row.consumed_at !== null) return { status: "invalid" };

  const nowIso = now.toISOString();
  if (row.expires_at <= nowIso) return { status: "expired" };

  class AccountVanished extends Error {}

  try {
    return db.transaction((): VerificationOutcome => {
      const consumed = consumeVerificationToken(db, presentedHash, nowIso);
      if (consumed === undefined) return { status: "invalid" };

      const user = findUserBySubject(db, consumed.subject);
      if (user === undefined) throw new AccountVanished();

      if (!markEmailVerified(db, consumed.subject, consumed.email)) {
        throw new AccountVanished();
      }

      recordAudit(db, {
        actorKind: "account",
        actorSubject: user.subject,
        actorLabel: user.username,
        action: "user.email_verified",
        targetKind: "user",
        targetId: user.subject,
        detail: { purpose: "email_verify" },
      });

      return {
        status: "verified",
        subject: user.subject,
        username: user.username,
        email: consumed.email,
      };
    })();
  } catch (error) {
    if (error instanceof AccountVanished) return { status: "invalid" };
    throw error;
  }
}

function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
