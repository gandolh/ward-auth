import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listAudit } from "../db/audit-log.js";
import { findRefreshToken, hashRefreshToken, listFamily, listLiveTokensForSubject } from "../db/refresh-tokens.js";
import { freshDb, seedUser } from "../db/test-support.js";
import { setDisabled } from "../db/users.js";
import {
  REFRESH_RACE_GRACE_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  endSession,
  issueRefreshToken,
  refreshCookieMaxAge,
  rotateRefreshToken,
  subjectForRefreshToken,
  usableAccount,
} from "./refresh.js";

let db: Database.Database;
let subject: string;

beforeEach(() => {
  db = freshDb();
  subject = seedUser(db, "alice").subject;
});

afterEach(() => {
  db.close();
});

function afterGrace(): Date {
  return new Date(Date.now() + (REFRESH_RACE_GRACE_SECONDS + 1) * 1000);
}

describe("issueRefreshToken", () => {
  it("stores only the hash, never the token", () => {
    const issued = issueRefreshToken(db, subject);

    expect(issued.token).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.row.token_hash).toBe(hashRefreshToken(issued.token));

    const dump = JSON.stringify(db.prepare("SELECT * FROM refresh_tokens").all());
    expect(dump).not.toContain(issued.token);
    expect(dump).toContain(issued.row.token_hash);
  });

  it("gives each login its own family", () => {
    const a = issueRefreshToken(db, subject);
    const b = issueRefreshToken(db, subject);

    expect(a.row.family_id).not.toBe(b.row.family_id);
  });

  it("expires 30 days out", () => {
    const now = new Date("2026-09-04T12:00:00.000Z");
    const issued = issueRefreshToken(db, subject, { now });

    expect(Date.parse(issued.row.expires_at) - now.getTime()).toBe(REFRESH_TOKEN_TTL_SECONDS * 1000);
  });
});

describe("rotateRefreshToken — the happy path", () => {
  it("returns R2, invalidates R1, and keeps the family", () => {
    const r1 = issueRefreshToken(db, subject);
    const outcome = rotateRefreshToken(db, r1.token);

    expect(outcome.status).toBe("rotated");
    if (outcome.status !== "rotated") return;

    expect(outcome.subject).toBe(subject);
    expect(outcome.refreshToken).not.toBe(r1.token);
    expect(outcome.row.family_id).toBe(r1.row.family_id);

    const spent = findRefreshToken(db, r1.row.token_hash);
    expect(spent?.used_at).not.toBeNull();
    expect(spent?.revoked_reason).toBe("rotated");

    const live = listLiveTokensForSubject(db, subject);
    expect(live).toHaveLength(1);
    expect(live[0]?.token_hash).toBe(hashRefreshToken(outcome.refreshToken));
  });

  it("R2 works, and rotating it again chains within the same family", () => {
    const r1 = issueRefreshToken(db, subject);
    const first = rotateRefreshToken(db, r1.token);
    expect(first.status).toBe("rotated");
    if (first.status !== "rotated") return;

    const second = rotateRefreshToken(db, first.refreshToken);
    expect(second.status).toBe("rotated");
    if (second.status !== "rotated") return;

    expect(second.row.family_id).toBe(r1.row.family_id);
    expect(listFamily(db, r1.row.family_id)).toHaveLength(3);
    expect(listLiveTokensForSubject(db, subject)).toHaveLength(1);
  });

  it("R2 inherits the family's absolute expiry rather than sliding 30 days out", () => {
    const r1 = issueRefreshToken(db, subject);
    const outcome = rotateRefreshToken(db, r1.token);
    if (outcome.status !== "rotated") return expect.unreachable();

    expect(outcome.row.expires_at).toBe(r1.row.expires_at);
  });

  it("writes no audit row for an ordinary rotation", () => {
    const r1 = issueRefreshToken(db, subject);
    rotateRefreshToken(db, r1.token);

    expect(listAudit(db)).toHaveLength(0);
  });
});

describe("rotateRefreshToken — reuse detection", () => {
  it("refreshing twice with the same token revokes the whole family", () => {
    const r1 = issueRefreshToken(db, subject);

    const first = rotateRefreshToken(db, r1.token);
    expect(first.status).toBe("rotated");
    if (first.status !== "rotated") return;

    const replay = rotateRefreshToken(db, r1.token, afterGrace());

    expect(replay.status).toBe("reuse_detected");
    if (replay.status !== "reuse_detected") return;
    expect(replay.familyId).toBe(r1.row.family_id);
    expect(replay.subject).toBe(subject);
    expect(replay.revoked).toBe(1);

    expect(listLiveTokensForSubject(db, subject)).toEqual([]);

    expect(rotateRefreshToken(db, first.refreshToken, afterGrace()).status).toBe("revoked");

    for (const member of listFamily(db, r1.row.family_id)) {
      expect(member.revoked_at).not.toBeNull();
    }
  });

  it("records the reuse to audit_log with the family, and no token or hash", () => {
    const r1 = issueRefreshToken(db, subject);
    rotateRefreshToken(db, r1.token);
    rotateRefreshToken(db, r1.token, afterGrace(), { presentedBy: "185.220.101.99" });

    const rows = listAudit(db, { action: "session.reuse_detected" });
    expect(rows).toHaveLength(1);

    const row = rows[0]!;
    expect(row.actor_kind).toBe("system");
    expect(row.actor_subject).toBeNull();
    expect(row.target_kind).toBe("session");
    expect(row.target_id).toBe(r1.row.family_id);

    const detail = JSON.parse(row.detail!) as {
      subject: string;
      tokensRevoked: number;
      ip: string | null;
    };
    expect(detail.subject).toBe(subject);
    expect(detail.tokensRevoked).toBe(1);
    expect(detail.ip).toBe("185.220.101.99");

    expect(row.detail).not.toContain(r1.token);
    expect(row.detail).not.toContain(r1.row.token_hash);
  });

  it("a revoked family cannot be revived", () => {
    const r1 = issueRefreshToken(db, subject);
    const first = rotateRefreshToken(db, r1.token);
    if (first.status !== "rotated") return expect.unreachable();

    rotateRefreshToken(db, r1.token, afterGrace());

    const beforeCount = listFamily(db, r1.row.family_id).length;

    expect(rotateRefreshToken(db, first.refreshToken, afterGrace()).status).toBe("revoked");
    expect(rotateRefreshToken(db, r1.token, afterGrace()).status).toBe("reuse_detected");

    expect(listFamily(db, r1.row.family_id)).toHaveLength(beforeCount);
    expect(listLiveTokensForSubject(db, subject)).toEqual([]);
  });

  it("preserves the reason that killed a row first", () => {
    const r1 = issueRefreshToken(db, subject);
    rotateRefreshToken(db, r1.token);
    rotateRefreshToken(db, r1.token, afterGrace());

    expect(findRefreshToken(db, r1.row.token_hash)?.revoked_reason).toBe("rotated");
  });

  it("leaves other families alone", () => {
    const laptop = issueRefreshToken(db, subject);
    const phone = issueRefreshToken(db, subject);

    rotateRefreshToken(db, laptop.token);
    rotateRefreshToken(db, laptop.token, afterGrace());

    expect(rotateRefreshToken(db, phone.token).status).toBe("rotated");
  });
});

describe("rotateRefreshToken — the same-token race is not theft", () => {
  it("leaves the family alive, with the winner's R2 still usable", () => {
    const r1 = issueRefreshToken(db, subject);

    const winner = rotateRefreshToken(db, r1.token);
    expect(winner.status).toBe("rotated");
    if (winner.status !== "rotated") return;

    const loser = rotateRefreshToken(db, r1.token, new Date(), { presentedBy: "203.0.113.9" });

    expect(loser.status).toBe("refresh_raced");
    if (loser.status !== "refresh_raced") return;
    expect(loser.familyId).toBe(r1.row.family_id);
    expect(loser.subject).toBe(subject);

    const live = listLiveTokensForSubject(db, subject);
    expect(live).toHaveLength(1);
    expect(live[0]?.token_hash).toBe(hashRefreshToken(winner.refreshToken));

    expect(rotateRefreshToken(db, winner.refreshToken).status).toBe("rotated");
  });

  it("records session.refresh_raced — a distinct action, with the presenter's address", () => {
    const r1 = issueRefreshToken(db, subject);
    rotateRefreshToken(db, r1.token);
    rotateRefreshToken(db, r1.token, new Date(), { presentedBy: "203.0.113.9" });

    expect(listAudit(db, { action: "session.reuse_detected" })).toHaveLength(0);

    const rows = listAudit(db, { action: "session.refresh_raced" });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.target_id).toBe(r1.row.family_id);

    const detail = JSON.parse(rows[0]!.detail!) as { subject: string; ip: string | null };
    expect(detail.subject).toBe(subject);
    expect(detail.ip).toBe("203.0.113.9");

    expect(rows[0]!.detail).not.toContain(r1.token);
    expect(rows[0]!.detail).not.toContain(r1.row.token_hash);
  });

  it("still kills the family for a replay after the grace window", () => {
    const r1 = issueRefreshToken(db, subject);
    rotateRefreshToken(db, r1.token);

    const replay = rotateRefreshToken(db, r1.token, afterGrace());

    expect(replay.status).toBe("reuse_detected");
    if (replay.status !== "reuse_detected") return;
    expect(replay.revoked).toBe(1);
    expect(listLiveTokensForSubject(db, subject)).toEqual([]);
    expect(listAudit(db, { action: "session.reuse_detected" })).toHaveLength(1);
    expect(listAudit(db, { action: "session.refresh_raced" })).toHaveLength(0);
  });

  it("still kills the family when the successor was already spent", () => {
    const r1 = issueRefreshToken(db, subject);
    const second = rotateRefreshToken(db, r1.token);
    if (second.status !== "rotated") return expect.unreachable();
    const third = rotateRefreshToken(db, second.refreshToken);
    if (third.status !== "rotated") return expect.unreachable();

    const replay = rotateRefreshToken(db, r1.token);

    expect(replay.status).toBe("reuse_detected");
    if (replay.status !== "reuse_detected") return;
    expect(replay.revoked).toBe(1);

    expect(listLiveTokensForSubject(db, subject)).toEqual([]);
    expect(rotateRefreshToken(db, third.refreshToken).status).toBe("revoked");
    expect(listAudit(db, { action: "session.refresh_raced" })).toHaveLength(0);
  });

  it("treats a replay in a family with no live tip as theft, not a race", () => {
    const r1 = issueRefreshToken(db, subject);
    rotateRefreshToken(db, r1.token);
    endSession(db, r1.token);

    expect(rotateRefreshToken(db, r1.token).status).toBe("reuse_detected");
    expect(listAudit(db, { action: "session.refresh_raced" })).toHaveLength(0);
  });
});

describe("the reuse alarm is bounded", () => {
  it("writes one row per family however many times a spent token is replayed", () => {
    const r1 = issueRefreshToken(db, subject);
    rotateRefreshToken(db, r1.token);

    for (let i = 0; i < 25; i += 1) {
      const outcome = rotateRefreshToken(db, r1.token, afterGrace());
      expect(outcome.status).toBe("reuse_detected");
    }

    expect(listAudit(db, { action: "session.reuse_detected" })).toHaveLength(1);
  });

  it("reports revoked: 0 for the replays that did nothing", () => {
    const r1 = issueRefreshToken(db, subject);
    rotateRefreshToken(db, r1.token);

    const first = rotateRefreshToken(db, r1.token, afterGrace());
    const second = rotateRefreshToken(db, r1.token, afterGrace());

    if (first.status !== "reuse_detected") return expect.unreachable();
    if (second.status !== "reuse_detected") return expect.unreachable();
    expect(first.revoked).toBe(1);
    expect(second.revoked).toBe(0);
  });
});

describe("subjectForRefreshToken", () => {
  it("names the subject for any row, and nothing for an unknown hash", () => {
    const issued = issueRefreshToken(db, subject);
    expect(subjectForRefreshToken(db, issued.token)).toBe(subject);

    endSession(db, issued.token);
    expect(subjectForRefreshToken(db, issued.token)).toBe(subject);

    expect(subjectForRefreshToken(db, "f".repeat(64))).toBeUndefined();
  });
});

describe("rotateRefreshToken — the other refusals", () => {
  it("refuses an unknown token without touching anything", () => {
    const outcome = rotateRefreshToken(db, "f".repeat(64));

    expect(outcome).toEqual({ status: "unknown" });
    expect(listAudit(db)).toHaveLength(0);
  });

  it("refuses an expired token", () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const expired = issueRefreshToken(db, subject, { expiresAt: past });

    const outcome = rotateRefreshToken(db, expired.token);

    expect(outcome.status).toBe("expired");
    expect(findRefreshToken(db, expired.row.token_hash)?.used_at).toBeNull();
    expect(listLiveTokensForSubject(db, subject)).toEqual([]);
  });

  it("refuses a token for a disabled account, and kills the family", () => {
    const issued = issueRefreshToken(db, subject);
    setDisabled(db, subject, true);

    const outcome = rotateRefreshToken(db, issued.token);

    expect(outcome.status).toBe("account_unusable");
    if (outcome.status !== "account_unusable") return;
    expect(outcome.subject).toBe(subject);

    expect(listLiveTokensForSubject(db, subject)).toEqual([]);

    const rows = listAudit(db, { action: "session.refresh_denied" });
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.detail!)).toMatchObject({ reason: "account_disabled" });

    setDisabled(db, subject, false);
    expect(listLiveTokensForSubject(db, subject)).toEqual([]);
  });

  it("refuses a token whose family a logout already killed", () => {
    const issued = issueRefreshToken(db, subject);
    endSession(db, issued.token);

    expect(rotateRefreshToken(db, issued.token).status).toBe("revoked");
  });
});

describe("endSession", () => {
  it("kills the presented token's family and audits it", () => {
    const issued = issueRefreshToken(db, subject);

    const result = endSession(db, issued.token);

    expect(result.ended).toBe(true);
    expect(result.familyId).toBe(issued.row.family_id);
    expect(listLiveTokensForSubject(db, subject)).toEqual([]);
    expect(findRefreshToken(db, issued.row.token_hash)?.revoked_reason).toBe("logout");

    const rows = listAudit(db, { action: "session.logout" });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actor_subject).toBe(subject);
  });

  it("kills only this device's family", () => {
    const laptop = issueRefreshToken(db, subject);
    const phone = issueRefreshToken(db, subject);

    endSession(db, laptop.token);

    const live = listLiveTokensForSubject(db, subject);
    expect(live).toHaveLength(1);
    expect(live[0]?.family_id).toBe(phone.row.family_id);
  });

  it("kills the whole chain, not just the presented token", () => {
    const r1 = issueRefreshToken(db, subject);
    const rotated = rotateRefreshToken(db, r1.token);
    if (rotated.status !== "rotated") return expect.unreachable();

    endSession(db, rotated.refreshToken);

    expect(listLiveTokensForSubject(db, subject)).toEqual([]);
  });

  it("is silent and idempotent for a token it does not know", () => {
    expect(endSession(db, undefined)).toEqual({ ended: false, revoked: 0 });
    expect(endSession(db, "")).toEqual({ ended: false, revoked: 0 });
    expect(endSession(db, "f".repeat(64))).toEqual({ ended: false, revoked: 0 });

    const issued = issueRefreshToken(db, subject);
    expect(endSession(db, issued.token).ended).toBe(true);
    expect(endSession(db, issued.token).ended).toBe(false);
    expect(listAudit(db, { action: "session.logout" })).toHaveLength(1);
  });
});

describe("refreshCookieMaxAge", () => {
  it("is the row's remaining life, so the cookie cannot outlive it", () => {
    const now = new Date("2026-09-04T12:00:00.000Z");
    const issued = issueRefreshToken(db, subject, { now });

    expect(refreshCookieMaxAge(issued.row, now)).toBe(REFRESH_TOKEN_TTL_SECONDS);

    const later = new Date(now.getTime() + 10 * 24 * 3600 * 1000);
    expect(refreshCookieMaxAge(issued.row, later)).toBe(20 * 24 * 3600);
  });

  it("floors at one rather than at zero, because Max-Age=0 DELETES the cookie", () => {
    const nearlyOver = issueRefreshToken(db, subject, {
      expiresAt: new Date(Date.now() + 400).toISOString(),
    });
    expect(refreshCookieMaxAge(nearlyOver.row)).toBe(1);

    const past = issueRefreshToken(db, subject, {
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(refreshCookieMaxAge(past.row)).toBe(1);
  });
});

describe("usableAccount", () => {
  it("is the account unless it is disabled or gone", () => {
    expect(usableAccount(db, subject)?.username).toBe("alice");
    expect(usableAccount(db, "0".repeat(32))).toBeUndefined();

    setDisabled(db, subject, true);
    expect(usableAccount(db, subject)).toBeUndefined();
  });
});
