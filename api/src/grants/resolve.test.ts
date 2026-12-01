import { beforeEach, afterEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";

import { freshDb, seedApps, seedUser } from "../db/test-support.js";
import { grantRole, SUPERUSER_ACTOR } from "../db/grants.js";
import {
  generateRefreshToken,
  hashRefreshToken,
  insertRefreshToken,
  newFamilyId,
  revokeAllForSubject,
  revokeFamily,
} from "../db/refresh-tokens.js";
import { setDisabled } from "../db/users.js";
import { INACTIVE, hasLiveFamily, hasLiveSession, resolveSession } from "./resolve.js";

let db: Database.Database;
let subject: string;

const FUTURE = "2099-01-01T00:00:00.000Z";
const PAST = "2000-01-01T00:00:00.000Z";

function login(expiresAt = FUTURE, forSubject = subject): string {
  const familyId = newFamilyId();
  insertRefreshToken(db, {
    tokenHash: hashRefreshToken(generateRefreshToken()),
    subject: forSubject,
    familyId,
    expiresAt,
  });
  return familyId;
}

beforeEach(() => {
  db = freshDb();
  seedApps(db);
  subject = seedUser(db, "Alice", "alice@example.test").subject;
});

afterEach(() => {
  db.close();
});

describe("a live session", () => {
  it("returns active with the identity and the grants, grouped by app", () => {
    const familyId = login();
    grantRole(db, { subject, appSlug: "atrium", role: "admin", grantedBy: SUPERUSER_ACTOR });
    grantRole(db, { subject, appSlug: "atrium", role: "editor", grantedBy: SUPERUSER_ACTOR });
    grantRole(db, { subject, appSlug: "newspapper", role: "reader", grantedBy: SUPERUSER_ACTOR });

    expect(resolveSession(db, subject, familyId)).toEqual({
      active: true,
      subject,
      username: "Alice",
      grants: { atrium: ["admin", "editor"], newspapper: ["reader"] },
    });
  });

  it("is active with no grants at all — an account confers nothing on its own", () => {
    const familyId = login();

    expect(resolveSession(db, subject, familyId)).toEqual({
      active: true,
      subject,
      username: "Alice",
      grants: {},
    });
  });

  it("shows a grant added directly to the database on the very next call", () => {
    const familyId = login();
    expect(resolveSession(db, subject, familyId)).toMatchObject({ grants: {} });

    grantRole(db, { subject, appSlug: "prm", role: "admin", grantedBy: SUPERUSER_ACTOR });

    expect(resolveSession(db, subject, familyId)).toMatchObject({ grants: { prm: ["admin"] } });
  });

  it("shows a revoked grant disappearing just as fast", () => {
    const familyId = login();
    grantRole(db, { subject, appSlug: "prm", role: "admin", grantedBy: SUPERUSER_ACTOR });
    expect(resolveSession(db, subject, familyId)).toMatchObject({ grants: { prm: ["admin"] } });

    db.prepare(`DELETE FROM grants WHERE subject = ?`).run(subject);

    expect(resolveSession(db, subject, familyId)).toMatchObject({ grants: {} });
  });
});

describe("the response carries nothing an app cannot justify", () => {
  it("has exactly four fields and none of the account's private columns", () => {
    const familyId = login();
    grantRole(db, { subject, appSlug: "atrium", role: "admin", grantedBy: SUPERUSER_ACTOR });

    const result = resolveSession(db, subject, familyId);

    expect(Object.keys(result).sort()).toEqual(["active", "grants", "subject", "username"]);

    for (const forbidden of [
      "password_hash",
      "passwordHash",
      "email",
      "email_verified",
      "created_at",
      "updated_at",
      "disabled_at",
      "username_folded",
      "familyId",
      "family_id",
      "jti",
    ]) {
      expect(result).not.toHaveProperty(forbidden);
    }

    const serialised = JSON.stringify(result);
    expect(serialised).not.toContain("alice@example.test");
    expect(serialised).not.toContain("scrypt");
  });
});

describe("active is false, with one identical answer every time", () => {
  it("for an account with no refresh row at all", () => {
    expect(resolveSession(db, subject, newFamilyId())).toBe(INACTIVE);
  });

  it("for an account whose only family was revoked", () => {
    const familyId = login();
    expect(resolveSession(db, subject, familyId)).toMatchObject({ active: true });

    revokeFamily(db, familyId, "logout");

    expect(resolveSession(db, subject, familyId)).toBe(INACTIVE);
  });

  it("for an account swept by a reuse-detection family burn", () => {
    const familyId = login();
    revokeFamily(db, familyId, "reuse_detected");

    expect(resolveSession(db, subject, familyId)).toBe(INACTIVE);
  });

  it("for an account revoked estate-wide by an administrator", () => {
    const familyId = login();
    login();
    revokeAllForSubject(db, subject, "admin");

    expect(resolveSession(db, subject, familyId)).toBe(INACTIVE);
  });

  it("for a family that lapsed rather than being revoked", () => {
    const familyId = login(PAST);

    expect(resolveSession(db, subject, familyId)).toBe(INACTIVE);
  });

  it("for a disabled account that still holds a live family", () => {
    const familyId = login();
    expect(resolveSession(db, subject, familyId)).toMatchObject({ active: true });

    setDisabled(db, subject, true);

    expect(resolveSession(db, subject, familyId)).toBe(INACTIVE);
    expect(hasLiveSession(db, subject)).toBe(true);
  });

  it("and re-enabling the account brings it back with its grants intact", () => {
    const familyId = login();
    grantRole(db, { subject, appSlug: "atrium", role: "admin", grantedBy: SUPERUSER_ACTOR });
    setDisabled(db, subject, true);
    expect(resolveSession(db, subject, familyId)).toBe(INACTIVE);

    setDisabled(db, subject, false);

    expect(resolveSession(db, subject, familyId)).toEqual({
      active: true,
      subject,
      username: "Alice",
      grants: { atrium: ["admin"] },
    });
  });

  it("for a subject that has no row — a deleted account, or one that never existed", () => {
    expect(resolveSession(db, "0".repeat(32), newFamilyId())).toBe(INACTIVE);
  });

  it("for the superuser, which has no row anywhere and therefore no grants", () => {
    expect(resolveSession(db, "superuser", newFamilyId())).toBe(INACTIVE);
    expect(db.prepare(`SELECT count(*) FROM users`).pluck().get()).toBe(1);
  });

  it("answers with one shared frozen object, so no branch can add a reason", () => {
    const answers = [
      resolveSession(db, subject, newFamilyId()),
      resolveSession(db, "0".repeat(32), newFamilyId()),
      resolveSession(db, "superuser", newFamilyId()),
    ];

    for (const answer of answers) expect(answer).toBe(INACTIVE);
    expect(Object.isFrozen(INACTIVE)).toBe(true);
    expect(Object.keys(INACTIVE)).toEqual(["active"]);
  });
});

describe("what liveness can and cannot be established from", () => {
  it("tells one revoked family from a second live one on the same account", () => {
    const laptop = login();
    const phone = login();

    revokeFamily(db, laptop, "logout");

    expect(resolveSession(db, subject, laptop)).toBe(INACTIVE);
    expect(resolveSession(db, subject, phone)).toMatchObject({ active: true });
    expect(hasLiveSession(db, subject)).toBe(true);
  });

  it("goes inactive once the last family is gone, not before", () => {
    const first = login();
    const second = login();

    revokeFamily(db, first, "logout");
    expect(hasLiveSession(db, subject)).toBe(true);

    revokeFamily(db, second, "logout");
    expect(hasLiveSession(db, subject)).toBe(false);
    expect(resolveSession(db, subject, second)).toBe(INACTIVE);
  });

  it("is scoped to the account — another person's live session does not help", () => {
    const other = seedUser(db, "Bob").subject;
    login(FUTURE, other);

    expect(hasLiveSession(db, other)).toBe(true);
    expect(resolveSession(db, subject, newFamilyId())).toBe(INACTIVE);

    const bobsFamily = login(FUTURE, other);
    expect(resolveSession(db, subject, bobsFamily)).toBe(INACTIVE);
  });

  it("takes the caller's `now`, so liveness is evaluated at one instant", () => {
    const familyId = login("2030-01-01T00:00:00.000Z");

    expect(resolveSession(db, subject, familyId, "2029-12-31T23:59:59.999Z")).toMatchObject({
      active: true,
    });
    expect(resolveSession(db, subject, familyId, "2030-01-01T00:00:00.001Z")).toBe(INACTIVE);
  });
});

describe("hasLiveFamily — the per-family check `sid` makes possible", () => {
  it("is true for a family with a live member", () => {
    const familyId = login();
    expect(hasLiveFamily(db, familyId, subject)).toBe(true);
  });

  it("is false once that family is revoked, independent of any other family", () => {
    const laptop = login();
    const phone = login();

    revokeFamily(db, laptop, "logout");

    expect(hasLiveFamily(db, laptop, subject)).toBe(false);
    expect(hasLiveFamily(db, phone, subject)).toBe(true);
  });

  it("is false for a family that belongs to somebody else", () => {
    const other = seedUser(db, "Bob", "bob@example.test").subject;
    const mine = login();
    const theirs = login(FUTURE, other);

    expect(hasLiveFamily(db, mine, subject)).toBe(true);
    expect(hasLiveFamily(db, theirs, other)).toBe(true);
    expect(hasLiveFamily(db, theirs, subject)).toBe(false);
  });

  it("is false for a family id that was never created", () => {
    expect(hasLiveFamily(db, newFamilyId(), subject)).toBe(false);
  });

  it("is false once the family's row has lapsed", () => {
    const familyId = login(PAST);
    expect(hasLiveFamily(db, familyId, subject)).toBe(false);
  });

  it("takes the caller's `now`, same as `hasLiveSession`", () => {
    const familyId = login("2030-01-01T00:00:00.000Z");

    expect(hasLiveFamily(db, familyId, subject, "2029-12-31T23:59:59.999Z")).toBe(true);
    expect(hasLiveFamily(db, familyId, subject, "2030-01-01T00:00:00.001Z")).toBe(false);
  });
});
