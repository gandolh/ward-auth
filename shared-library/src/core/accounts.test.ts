import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  InvalidUserIdError,
  SESSION_ABSOLUTE_SECONDS,
  SESSION_IDLE_SECONDS,
  SESSION_RENEW_INTERVAL_SECONDS,
  UserDisabledError,
  createAccounts,
  seedUsers,
  type Accounts,
} from "./accounts.js";
import { UsernamePolicyError, hashSessionToken } from "./identifiers.js";
import { PasswordPolicyError, hashPassword, spendDummyHash, verifyPassword } from "./password.js";
import { createSqliteStore, type SqliteAuthStore } from "../store/sqlite.js";
import { UserIdTakenError, UsernameTakenError } from "../store/types.js";

vi.mock("./password.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./password.js")>();
  return {
    ...actual,
    hashPassword: vi.fn(actual.hashPassword),
    spendDummyHash: vi.fn(actual.spendDummyHash),
    verifyPassword: vi.fn(actual.verifyPassword),
  };
});

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 9, 13, 12, 0, 0);

let clock: number;
let store: SqliteAuthStore;
let accounts: Accounts;

beforeEach(() => {
  clock = START;
  store = createSqliteStore(new Database(":memory:"));
  accounts = createAccounts({ store, now: () => clock });
  vi.mocked(spendDummyHash).mockClear();
  vi.mocked(verifyPassword).mockClear();
});

describe("createUser", () => {
  it("mints a 128-bit hex id and hashes the password", async () => {
    const user = await accounts.createUser({
      username: " Alice ",
      password: "correct horse",
      role: "member",
    });

    expect(user).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{32}$/),
      username: "Alice",
      role: "member",
      hasPassword: true,
      disabled: false,
    });
    const row = store.findUserById(user.id);
    expect(row?.passwordHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(row?.usernameFolded).toBe("alice");
  });

  it("keeps an id the app supplies, so migrated rows keep their keys", async () => {
    const subject = "0123456789abcdef0123456789abcdef";
    const user = await accounts.createUser({
      id: subject,
      username: "alice",
      password: "correct horse",
      role: "member",
    });
    expect(user.id).toBe(subject);
  });

  it("refuses an unusable supplied id, and a reused one", async () => {
    await expect(
      accounts.createUser({ id: "has space", username: "a", password: "correct horse", role: "r" }),
    ).rejects.toBeInstanceOf(InvalidUserIdError);

    await accounts.createUser({ id: "x1", username: "a", password: "correct horse", role: "r" });
    await expect(
      accounts.createUser({ id: "x1", username: "b", password: "correct horse", role: "r" }),
    ).rejects.toBeInstanceOf(UserIdTakenError);
  });

  it("treats usernames differing only in case or Unicode form as one", async () => {
    await accounts.createUser({ username: "Alice", password: "correct horse", role: "r" });
    await expect(
      accounts.createUser({ username: "ａlice", password: "correct horse", role: "r" }),
    ).rejects.toBeInstanceOf(UsernameTakenError);
  });

  it("refuses a name that reads the same as another user's, and creates an unrelated one", async () => {
    for (const username of ["alice", "bob", "rnodern"]) {
      await accounts.createUser({ username, password: "correct horse", role: "r" });
    }
    for (const username of ["AIice", "b0b", "\u0430lice", "MODERN"]) {
      await expect(
        accounts.createUser({ username, password: "correct horse", role: "r" }),
        username,
      ).rejects.toBeInstanceOf(UsernameTakenError);
      expect(await accounts.findUserByUsername(username)).toBeUndefined();
    }
    expect(await accounts.createUser({ username: "dora", password: "correct horse", role: "r" })).toMatchObject({
      username: "dora",
    });
  });

  it("refuses control characters, odd whitespace and an empty name", async () => {
    for (const username of ["", "   ", "al\u0000ice", "al ice", "al  ice", "a\tb"]) {
      await expect(accounts.createUser({ username, password: "correct horse", role: "r" })).rejects.toBeInstanceOf(
        UsernamePolicyError,
      );
    }
  });

  it("applies the password policy", async () => {
    await expect(accounts.createUser({ username: "alice", password: "short", role: "r" })).rejects.toBeInstanceOf(
      PasswordPolicyError,
    );
  });

  it("creates a user with no local password", async () => {
    const user = await accounts.createUser({ username: "wardonly", role: "member" });
    expect(user.hasPassword).toBe(false);
    expect(store.findUserById(user.id)?.passwordHash).toBeNull();
  });
});

describe("verifyCredentials", () => {
  beforeEach(async () => {
    await accounts.createUser({ username: "alice", password: "correct horse", role: "member" });
  });

  it("accepts the right password under any casing of the name", async () => {
    expect((await accounts.verifyCredentials("ALICE", "correct horse"))?.username).toBe("alice");
  });

  it("rejects a wrong password without the dummy hash, since the real one ran", async () => {
    expect(await accounts.verifyCredentials("alice", "wrong horse")).toBeUndefined();
    expect(spendDummyHash).not.toHaveBeenCalled();
  });

  it("spends the dummy hash for an unknown username", async () => {
    expect(await accounts.verifyCredentials("nobody", "correct horse")).toBeUndefined();
    expect(spendDummyHash).toHaveBeenCalledTimes(1);
  });

  it("spends the dummy hash for a user with no local password", async () => {
    await accounts.createUser({ username: "wardonly", role: "member" });
    expect(await accounts.verifyCredentials("wardonly", "")).toBeUndefined();
    expect(await accounts.verifyCredentials("wardonly", "anything")).toBeUndefined();
    expect(spendDummyHash).toHaveBeenCalledTimes(2);
  });
});

describe("checkPassword", () => {
  let userId: string;

  beforeEach(async () => {
    userId = (await accounts.createUser({ username: "alice", password: "correct horse", role: "member" })).id;
  });

  it("answers true for the right password and changes nothing", async () => {
    const one = await accounts.startSession(userId);
    const two = await accounts.startSession(userId);
    const before = store.findUserById(userId);

    expect(await accounts.checkPassword(userId, "correct horse")).toBe(true);
    expect(await accounts.resolveSession(one.token)).toBeDefined();
    expect(await accounts.resolveSession(two.token)).toBeDefined();
    expect(store.findUserById(userId)).toEqual(before);
  });

  it("answers false for a wrong password, from the real hash", async () => {
    expect(await accounts.checkPassword(userId, "wrong horse")).toBe(false);
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    expect(spendDummyHash).not.toHaveBeenCalled();
  });

  it("spends the dummy hash for an unknown id and for a user with no local password", async () => {
    const wardOnly = await accounts.createUser({ username: "wardonly", role: "member" });
    expect(await accounts.checkPassword("no-such-user", "correct horse")).toBe(false);
    expect(await accounts.checkPassword(wardOnly.id, "anything")).toBe(false);
    expect(spendDummyHash).toHaveBeenCalledTimes(2);
  });

  it("answers false for a disabled user's right password, at one real hash", async () => {
    await accounts.disableUser(userId);
    expect(await accounts.checkPassword(userId, "correct horse")).toBe(false);
    expect(verifyPassword).toHaveBeenCalledTimes(1);
  });
});

/** Runs `meanwhile` once, after the next password check has its answer and before the caller gets it. */
async function duringTheNextCheck(meanwhile: () => Promise<unknown>): Promise<void> {
  const { verifyPassword: check } = await vi.importActual<typeof import("./password.js")>("./password.js");
  vi.mocked(verifyPassword).mockImplementationOnce(async (password, stored) => {
    const ok = await check(password, stored);
    await meanwhile();
    return ok;
  });
}

/** The same for the next new password's hash. */
async function duringTheNextHash(meanwhile: () => Promise<unknown>): Promise<void> {
  const { hashPassword: hash } = await vi.importActual<typeof import("./password.js")>("./password.js");
  vi.mocked(hashPassword).mockImplementationOnce(async (password) => {
    const hashed = await hash(password);
    await meanwhile();
    return hashed;
  });
}

describe("signIn", () => {
  let userId: string;

  beforeEach(async () => {
    userId = (await accounts.createUser({ username: "alice", password: "correct horse", role: "member" })).id;
  });

  it("opens a session for the right password, under any casing of the name", async () => {
    const signedIn = await accounts.signIn("ALICE", "correct horse");

    expect(signedIn?.user).toEqual({
      id: userId,
      username: "alice",
      role: "member",
      hasPassword: true,
      disabled: false,
    });
    expect(signedIn?.session).toMatchObject({ userId, origin: "local", wardSid: null });
    expect((await accounts.resolveSession(signedIn?.token))?.user.id).toBe(userId);
  });

  it("opens nothing for a wrong password, an unknown name, no password or a disabled user, at one hash each", async () => {
    await accounts.createUser({ username: "from-ward", role: "member" });
    expect(await accounts.signIn("alice", "wrong horse")).toBeUndefined();
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    expect(await accounts.signIn("nobody", "correct horse")).toBeUndefined();
    expect(await accounts.signIn("from-ward", "correct horse")).toBeUndefined();
    expect(spendDummyHash).toHaveBeenCalledTimes(2);
    store.setDisabled(userId, clock, clock);
    expect(await accounts.signIn("alice", "correct horse")).toBeUndefined();
    expect(verifyPassword).toHaveBeenCalledTimes(2);
    expect(store.deleteUserSessions(userId)).toBe(0);
  });

  it.each([
    { what: "a password set", change: () => accounts.setPassword(userId, "a reset password") },
    { what: "a disable", change: () => accounts.disableUser(userId) },
  ])("opens nothing when $what lands during the check", async ({ change }) => {
    await duringTheNextCheck(change);
    expect(await accounts.signIn("alice", "correct horse")).toBeUndefined();
    expect(store.deleteUserSessions(userId)).toBe(0);
  });

  it("ends the session it stored when a password is set right after", async () => {
    const racing = createAccounts({
      now: () => clock,
      store: {
        ...store,
        createSession: async (session) => {
          store.createSession(session);
          store.setPasswordHash(userId, "another hash", clock);
        },
      },
    });
    expect(await racing.signIn("alice", "correct horse")).toBeUndefined();
    expect(store.deleteUserSessions(userId)).toBe(0);
  });
});

describe("sessions", () => {
  let userId: string;

  beforeEach(async () => {
    userId = (await accounts.createUser({ username: "alice", password: "correct horse", role: "member" })).id;
  });

  it("stores only the hash of a 32-byte token", async () => {
    const { token, session } = await accounts.startSession(userId);

    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(session.idHash).toBe(hashSessionToken(token));
    expect(store.findSession(token)).toBeUndefined();
    expect(session).toMatchObject({
      origin: "local",
      wardSid: null,
      expiresAt: START + SESSION_IDLE_SECONDS * 1000,
    });
  });

  it("resolves a live token to its user, and nothing for junk", async () => {
    const { token } = await accounts.startSession(userId);

    expect((await accounts.resolveSession(token))?.user.username).toBe("alice");
    expect(await accounts.resolveSession("not-a-token")).toBeUndefined();
    expect(await accounts.resolveSession(undefined)).toBeUndefined();
    expect(await accounts.resolveSession("")).toBeUndefined();
  });

  it("does not write on every request: no renewal inside the interval", async () => {
    const { token, session } = await accounts.startSession(userId);
    clock += SESSION_RENEW_INTERVAL_SECONDS * 1000 - 1;

    const resolved = await accounts.resolveSession(token);
    expect(resolved?.renewed).toBe(false);
    expect(store.findSession(session.idHash)?.expiresAt).toBe(session.expiresAt);
  });

  it("slides the idle expiry once the interval has passed", async () => {
    const { token, session } = await accounts.startSession(userId);
    clock += 3 * DAY;

    const resolved = await accounts.resolveSession(token);
    expect(resolved?.renewed).toBe(true);
    expect(resolved?.session.expiresAt).toBe(clock + SESSION_IDLE_SECONDS * 1000);
    expect(store.findSession(session.idHash)?.expiresAt).toBe(clock + SESSION_IDLE_SECONDS * 1000);
  });

  it("ends a session left idle past the idle timeout, and deletes the row", async () => {
    const { token, session } = await accounts.startSession(userId);
    clock += SESSION_IDLE_SECONDS * 1000;

    expect(await accounts.resolveSession(token)).toBeUndefined();
    expect(store.findSession(session.idHash)).toBeUndefined();
  });

  it("never renews past the absolute ceiling, however active", async () => {
    const { token } = await accounts.startSession(userId);
    const ceiling = START + SESSION_ABSOLUTE_SECONDS * 1000;

    for (let day = 1; day < 30; day += 1) {
      clock = START + day * DAY;
      const resolved = await accounts.resolveSession(token);
      expect(resolved).toBeDefined();
      expect(resolved!.session.expiresAt).toBeLessThanOrEqual(ceiling);
    }

    clock = ceiling;
    expect(await accounts.resolveSession(token)).toBeUndefined();
  });

  it("refuses a Ward origin without a Ward sid, and a sid on a local session", async () => {
    await expect(accounts.startSession(userId, { origin: "ward" })).rejects.toThrow(TypeError);
    await expect(accounts.startSession(userId, { wardSid: "family" })).rejects.toThrow(TypeError);

    const { session } = await accounts.startSession(userId, { origin: "ward", wardSid: "family" });
    expect(session).toMatchObject({ origin: "ward", wardSid: "family" });
  });

  it("ends one session by token", async () => {
    const a = await accounts.startSession(userId);
    const b = await accounts.startSession(userId);
    await accounts.endSession(a.token);

    expect(await accounts.resolveSession(a.token)).toBeUndefined();
    expect(await accounts.resolveSession(b.token)).toBeDefined();
  });
});

describe("changePassword", () => {
  let userId: string;

  beforeEach(async () => {
    userId = (await accounts.createUser({ username: "alice", password: "correct horse", role: "member" })).id;
  });

  it("ends every other session and keeps the one the change came from", async () => {
    const here = await accounts.startSession(userId);
    const laptop = await accounts.startSession(userId);
    const phone = await accounts.startSession(userId);

    expect(await accounts.changePassword(userId, "correct horse", "battery staple", here.session.idHash)).toBe(true);

    expect(await accounts.resolveSession(here.token)).toBeDefined();
    expect(await accounts.resolveSession(laptop.token)).toBeUndefined();
    expect(await accounts.resolveSession(phone.token)).toBeUndefined();
    expect(await accounts.verifyCredentials("alice", "battery staple")).toBeDefined();
    expect(await accounts.verifyCredentials("alice", "correct horse")).toBeUndefined();
  });

  it("refuses a wrong current password and changes nothing", async () => {
    const other = await accounts.startSession(userId);
    expect(await accounts.changePassword(userId, "wrong horse", "battery staple")).toBe(false);
    expect(await accounts.resolveSession(other.token)).toBeDefined();
    expect(await accounts.verifyCredentials("alice", "correct horse")).toBeDefined();
  });

  it("checks the new password's policy before anything else", async () => {
    await expect(accounts.changePassword(userId, "wrong horse", "short")).rejects.toBeInstanceOf(PasswordPolicyError);
  });

  it.each([
    { when: "the check of the old password", during: duringTheNextCheck },
    { when: "the hash of the new one", during: duringTheNextHash },
  ])("keeps a password that was set during $when, and answers false", async ({ during }) => {
    const reset = await hashPassword("a reset password");
    await during(async () => {
      store.setPasswordHash(userId, reset, clock);
      store.deleteUserSessions(userId);
    });

    expect(await accounts.changePassword(userId, "correct horse", "battery staple")).toBe(false);

    expect(await accounts.verifyCredentials("alice", "a reset password")).toBeDefined();
    expect(await accounts.verifyCredentials("alice", "battery staple")).toBeUndefined();
  });

  it("changes nothing for a user who is disabled meanwhile", async () => {
    await duringTheNextHash(() => accounts.disableUser(userId));
    expect(await accounts.changePassword(userId, "correct horse", "battery staple")).toBe(false);

    await accounts.enableUser(userId);
    expect(await accounts.verifyCredentials("alice", "correct horse")).toBeDefined();
  });
});

describe("renameUser", () => {
  let userId: string;

  beforeEach(async () => {
    userId = (
      await accounts.createUser({
        username: "user-1a2b3c4d",
        password: "correct horse",
        role: "member",
      })
    ).id;
  });

  it("signs in under the new name only, keeping the id and every session", async () => {
    const here = await accounts.startSession(userId);
    const phone = await accounts.startSession(userId);

    expect(await accounts.renameUser(userId, "  Alice ")).toEqual({
      id: userId,
      username: "Alice",
      role: "member",
      hasPassword: true,
      disabled: false,
    });

    expect(await accounts.verifyCredentials("alice", "correct horse")).toMatchObject({
      id: userId,
    });
    expect(await accounts.verifyCredentials("user-1a2b3c4d", "correct horse")).toBeUndefined();
    expect(await accounts.resolveSession(here.token)).toBeDefined();
    expect(await accounts.resolveSession(phone.token)).toBeDefined();
  });

  it("refuses a name another user holds in any case, and a name the policy refuses", async () => {
    await accounts.createUser({ username: "bob", password: "bob's password", role: "member" });

    await expect(accounts.renameUser(userId, "BOB")).rejects.toBeInstanceOf(UsernameTakenError);
    await expect(accounts.renameUser(userId, "   ")).rejects.toBeInstanceOf(UsernamePolicyError);
    expect(await accounts.findUserById(userId)).toMatchObject({ username: "user-1a2b3c4d" });
  });

  it("refuses a name that reads the same as another user's, and allows one that reads as the user's own", async () => {
    await accounts.createUser({ username: "bob", password: "bob's password", role: "member" });

    await expect(accounts.renameUser(userId, "b0b")).rejects.toBeInstanceOf(UsernameTakenError);
    expect(await accounts.findUserById(userId)).toMatchObject({ username: "user-1a2b3c4d" });

    expect(await accounts.renameUser(userId, "user-Ia2b3c4d")).toMatchObject({ username: "user-Ia2b3c4d" });
  });

  it("answers undefined for a user that does not exist", async () => {
    expect(await accounts.renameUser("nobody", "carol")).toBeUndefined();
    expect(await accounts.findUserByUsername("carol")).toBeUndefined();
  });
});

describe("disableUser and enableUser", () => {
  let userId: string;

  beforeEach(async () => {
    userId = (await accounts.createUser({ username: "alice", password: "correct horse", role: "member" })).id;
  });

  it("ends the user's sessions and refuses every way in, as for an unknown user", async () => {
    const { token } = await accounts.startSession(userId);
    const other = await accounts.startSession(userId);
    clock += HOUR;

    const disabled = await accounts.disableUser(userId);
    expect(disabled).toMatchObject({ id: userId, disabled: true });
    expect(store.findUserById(userId)?.disabledAt).toBe(clock);

    expect(await accounts.resolveSession(token)).toBeUndefined();
    expect(store.findSession(other.session.idHash)).toBeUndefined();
    expect(await accounts.verifyCredentials("alice", "correct horse")).toBeUndefined();
    await expect(accounts.startSession(userId)).rejects.toThrow(UserDisabledError);
    expect(await accounts.findUserById(userId)).toMatchObject({ disabled: true });
  });

  it("costs a disabled user's right and wrong password the same: one real hash each", async () => {
    await accounts.disableUser(userId);

    expect(await accounts.verifyCredentials("alice", "correct horse")).toBeUndefined();
    expect(await accounts.verifyCredentials("alice", "wrong horse")).toBeUndefined();
    expect(verifyPassword).toHaveBeenCalledTimes(2);
    expect(spendDummyHash).not.toHaveBeenCalled();
  });

  it("refuses a session minted in a race with the disable, and deletes it", async () => {
    store.setDisabled(userId, clock, clock);
    const idHash = hashSessionToken("raced");
    store.createSession({
      idHash,
      userId,
      origin: "local",
      wardSid: null,
      createdAt: clock,
      renewedAt: clock,
      expiresAt: clock + DAY,
    });

    expect(await accounts.resolveSession("raced")).toBeUndefined();
    expect(store.findSession(idHash)).toBeUndefined();
  });

  it("restores access with the old password, but not the sessions it ended", async () => {
    const { token } = await accounts.startSession(userId);
    await accounts.disableUser(userId);

    const enabled = await accounts.enableUser(userId);
    expect(enabled).toMatchObject({ id: userId, disabled: false });
    expect(store.findUserById(userId)?.disabledAt).toBeNull();
    expect((await accounts.verifyCredentials("alice", "correct horse"))?.id).toBe(userId);
    const fresh = await accounts.startSession(userId);
    expect((await accounts.resolveSession(fresh.token))?.user.id).toBe(userId);
    expect(await accounts.resolveSession(token)).toBeUndefined();
  });

  it("keeps the first stamp when disabled twice, and leaves an active user alone", async () => {
    await accounts.disableUser(userId);
    const first = store.findUserById(userId)?.disabledAt;
    clock += DAY;
    await accounts.disableUser(userId);
    expect(store.findUserById(userId)?.disabledAt).toBe(first);

    await accounts.enableUser(userId);
    const updatedAt = store.findUserById(userId)?.updatedAt;
    clock += DAY;
    expect(await accounts.enableUser(userId)).toMatchObject({ disabled: false });
    expect(store.findUserById(userId)?.updatedAt).toBe(updatedAt);
  });

  it("answers undefined for a user that does not exist", async () => {
    expect(await accounts.disableUser("nobody")).toBeUndefined();
    expect(await accounts.enableUser("nobody")).toBeUndefined();
  });
});

describe("seedUsers", () => {
  it("creates missing users and leaves existing ones exactly as they were", async () => {
    await accounts.createUser({ username: "alice", password: "alice's own", role: "admin" });

    const result = await seedUsers(accounts, [
      { username: "Alice", password: "seeded password", role: "member" },
      { username: "bob", password: "seeded password", role: "member" },
    ]);

    expect(result).toEqual({ created: ["bob"], existing: ["Alice"] });
    expect(await accounts.verifyCredentials("alice", "alice's own")).toMatchObject({
      role: "admin",
    });
    expect(await accounts.verifyCredentials("bob", "seeded password")).toMatchObject({
      role: "member",
    });

    expect(await seedUsers(accounts, [{ username: "bob", password: "x".repeat(8), role: "r" }])).toEqual({
      created: [],
      existing: ["bob"],
    });
  });
});
