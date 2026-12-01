import type Database from "better-sqlite3";

import { recordAudit } from "../db/audit-log.js";
import {
  claimRefreshToken,
  findRefreshToken,
  generateRefreshToken,
  hashRefreshToken,
  insertRefreshToken,
  listFamily,
  newFamilyId,
  revokeFamily,
  revokeRefreshToken,
  type RefreshTokenRow,
} from "../db/refresh-tokens.js";
import { findUserBySubject, type UserRow } from "../db/users.js";
import { REFRESH_TOKEN_TTL_SECONDS } from "./cookie.js";

export const REFRESH_RACE_GRACE_SECONDS = 10;

export { REFRESH_TOKEN_TTL_SECONDS };

export interface IssuedRefreshToken {
  readonly token: string;
  readonly row: RefreshTokenRow;
}

export function issueRefreshToken(
  db: Database.Database,
  subject: string,
  options: { familyId?: string; expiresAt?: string; now?: Date } = {},
): IssuedRefreshToken {
  const now = options.now ?? new Date();
  const token = generateRefreshToken();
  const expiresAt = options.expiresAt ?? new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();

  const row = insertRefreshToken(db, {
    tokenHash: hashRefreshToken(token),
    subject,
    familyId: options.familyId ?? newFamilyId(),
    expiresAt,
  });

  return { token, row };
}

export type RotationOutcome =
  | {
      status: "rotated";
      subject: string;
      refreshToken: string;
      row: RefreshTokenRow;
      previous: RefreshTokenRow;
    }
  | {
      status: "reuse_detected";
      subject: string;
      familyId: string;
      revoked: number;
    }
  | {
      status: "refresh_raced";
      subject: string;
      familyId: string;
    }
  | { status: "unknown" }
  | { status: "expired"; subject: string; familyId: string }
  | { status: "revoked"; subject: string; familyId: string }
  | { status: "account_unusable"; subject: string; familyId: string };

export interface RotationOptions {
  presentedBy?: string;
}

export function rotateRefreshToken(
  db: Database.Database,
  presented: string,
  now: Date = new Date(),
  options: RotationOptions = {},
): RotationOutcome {
  const tokenHash = hashRefreshToken(presented);
  const nowIso = now.toISOString();

  const rotate = db.transaction((): RotationOutcome => {
    const claimed = claimRefreshToken(db, tokenHash, nowIso);

    if (claimed !== undefined) {
      return completeRotation(db, claimed, nowIso);
    }

    const row = findRefreshToken(db, tokenHash);
    if (row === undefined) {
      return { status: "unknown" };
    }

    if (row.used_at !== null) {
      return handleReuse(db, row, nowIso, options.presentedBy);
    }

    if (row.revoked_at !== null) {
      return { status: "revoked", subject: row.subject, familyId: row.family_id };
    }

    return { status: "expired", subject: row.subject, familyId: row.family_id };
  });

  return rotate();
}

function completeRotation(db: Database.Database, claimed: RefreshTokenRow, nowIso: string): RotationOutcome {
  const user = findUserBySubject(db, claimed.subject);

  if (user === undefined || user.disabled_at !== null) {
    const revoked = revokeFamily(db, claimed.family_id, "admin", nowIso);
    recordAudit(db, {
      actorKind: "system",
      actorLabel: "ward",
      action: "session.refresh_denied",
      targetKind: "session",
      targetId: claimed.family_id,
      detail: {
        subject: claimed.subject,
        reason: user === undefined ? "account_missing" : "account_disabled",
        tokensRevoked: revoked,
      },
    });
    return { status: "account_unusable", subject: claimed.subject, familyId: claimed.family_id };
  }

  const issued = issueRefreshToken(db, claimed.subject, {
    familyId: claimed.family_id,
    expiresAt: claimed.expires_at,
  });

  revokeRefreshToken(db, claimed.token_hash, "rotated", nowIso);

  return {
    status: "rotated",
    subject: claimed.subject,
    refreshToken: issued.token,
    row: issued.row,
    previous: claimed,
  };
}

function handleReuse(
  db: Database.Database,
  row: RefreshTokenRow,
  nowIso: string,
  presentedBy: string | undefined,
): RotationOutcome {
  const raced = raceSuccessor(db, row, nowIso);

  if (raced !== undefined) {
    recordAudit(db, {
      actorKind: "system",
      actorLabel: "ward",
      action: "session.refresh_raced",
      targetKind: "session",
      targetId: row.family_id,
      detail: {
        subject: row.subject,
        ip: presentedBy ?? null,
        presentedIssuedAt: row.issued_at,
        presentedUsedAt: row.used_at,
        successorIssuedAt: raced.issued_at,
      },
    });

    return { status: "refresh_raced", subject: row.subject, familyId: row.family_id };
  }

  const revoked = revokeFamily(db, row.family_id, "reuse_detected", nowIso);

  if (revoked > 0) {
    recordAudit(db, {
      actorKind: "system",
      actorLabel: "ward",
      action: "session.reuse_detected",
      targetKind: "session",
      targetId: row.family_id,
      detail: {
        subject: row.subject,
        ip: presentedBy ?? null,
        tokensRevoked: revoked,
        presentedIssuedAt: row.issued_at,
        presentedUsedAt: row.used_at,
      },
    });
  }

  return {
    status: "reuse_detected",
    subject: row.subject,
    familyId: row.family_id,
    revoked,
  };
}

function raceSuccessor(db: Database.Database, presented: RefreshTokenRow, nowIso: string): RefreshTokenRow | undefined {
  if (presented.used_at === null) return undefined;

  const presentedUsedAt = Date.parse(presented.used_at);
  const now = Date.parse(nowIso);
  if (Number.isNaN(presentedUsedAt) || Number.isNaN(now)) return undefined;

  let tip: RefreshTokenRow | undefined;

  for (const member of listFamily(db, presented.family_id)) {
    if (member.token_hash === presented.token_hash) continue;

    if (member.used_at !== null && Date.parse(member.used_at) >= presentedUsedAt) {
      return undefined;
    }

    if (member.used_at === null && member.revoked_at === null && Date.parse(member.expires_at) > now) {
      tip = member;
    }
  }

  if (tip === undefined) return undefined;

  if (now - Date.parse(tip.issued_at) > REFRESH_RACE_GRACE_SECONDS * 1000) return undefined;

  return tip;
}

export interface EndSessionResult {
  ended: boolean;
  subject?: string;
  familyId?: string;
  revoked: number;
}

export function endSession(
  db: Database.Database,
  presented: string | undefined,
  now: Date = new Date(),
): EndSessionResult {
  if (presented === undefined || presented.length === 0) {
    return { ended: false, revoked: 0 };
  }

  const tokenHash = hashRefreshToken(presented);
  const nowIso = now.toISOString();

  const end = db.transaction((): EndSessionResult => {
    const row = findRefreshToken(db, tokenHash);
    if (row === undefined) {
      return { ended: false, revoked: 0 };
    }

    const revoked = revokeFamily(db, row.family_id, "logout", nowIso);
    if (revoked > 0) {
      recordAudit(db, {
        actorKind: "account",
        actorSubject: row.subject,
        actorLabel: row.subject,
        action: "session.logout",
        targetKind: "session",
        targetId: row.family_id,
        detail: { tokensRevoked: revoked },
      });
    }

    return { ended: revoked > 0, subject: row.subject, familyId: row.family_id, revoked };
  });

  return end();
}

export function refreshCookieMaxAge(row: RefreshTokenRow, now: Date = new Date()): number {
  return Math.max(1, Math.floor((Date.parse(row.expires_at) - now.getTime()) / 1000));
}

export function subjectForRefreshToken(db: Database.Database, presented: string): string | undefined {
  return findRefreshToken(db, hashRefreshToken(presented))?.subject;
}

export interface PresentedSession {
  subject: string;
  familyId: string;
}

export function sessionForRefreshToken(db: Database.Database, presented: string): PresentedSession | undefined {
  const row = findRefreshToken(db, hashRefreshToken(presented));
  if (row === undefined) return undefined;
  return { subject: row.subject, familyId: row.family_id };
}

export function usableAccount(db: Database.Database, subject: string): UserRow | undefined {
  const user = findUserBySubject(db, subject);
  return user !== undefined && user.disabled_at === null ? user : undefined;
}
