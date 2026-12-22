import type Database from "better-sqlite3";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

// The steps of .claude/skills/verify-sessions/SignIns.tla on the real routes and a real SQLite file. A sign-in and a
// password change wait for the password check and for the access token's signature before their transaction. "hold"
// keeps a request at one of the two while something else happens. The last tests are Ward's side of SecondSignIn.tla.

type HoldPoint = "the password check" | "the signature";

const hold = vi.hoisted(() => {
  let next: { at: string; reached: () => void; until: Promise<void> } | undefined;
  return {
    at: (at: string): { reached: Promise<void>; release: () => void } => {
      let release = (): void => {};
      const until = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reached = new Promise<void>((resolve) => {
        next = { at, reached: resolve, until };
      });
      return { reached, release };
    },
    wait: async (at: string): Promise<void> => {
      if (next?.at !== at) return;
      const { reached, until } = next;
      next = undefined;
      reached();
      await until;
    },
  };
});

vi.mock("../tokens/service.js", async (original) => {
  const real = await original<typeof import("../tokens/service.js")>();
  return {
    ...real,
    mintAccessToken: async (...args: Parameters<typeof real.mintAccessToken>) => {
      const minted = await real.mintAccessToken(...args);
      await hold.wait("the signature");
      return minted;
    },
  };
});

vi.mock("./password.js", async (original) => {
  const real = await original<typeof import("./password.js")>();
  return {
    ...real,
    verifyPassword: async (...args: Parameters<typeof real.verifyPassword>) => {
      const ok = await real.verifyPassword(...args);
      await hold.wait("the password check");
      return ok;
    },
  };
});

const OLD = "the-first-password";
const NEW = "the-changed-password";
const FROM_THE_CONSOLE = "the-password-from-the-console";
const BOTH_WAITS: readonly HoldPoint[] = ["the password check", "the signature"];

let dir: string;
let db: Database.Database;
let app: FastifyInstance;
let subject: string;
let consoleCookie: string;

let mod: {
  lockout: typeof import("./lockout.js");
  password: typeof import("./password.js");
  superuser: typeof import("./superuser.js");
  tokens: typeof import("../db/refresh-tokens.js");
  users: typeof import("../db/users.js");
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-replay-"));

  process.env["PORT"] = "8797";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "ward.db");
  process.env["WARD_ADMIN_USERNAME"] = "test-superuser";
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = "https://ward.test";
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = join(dir, "outbox");
  process.env["WARD_MAIL_FROM"] = "ward@ward.test";

  const config = await import("../config.js");
  await (await import("../tokens/keygen.js")).generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  db = await (await import("../db/connection.js")).getDb();
  (await import("../db/migrate.js")).runMigrations(db);

  mod = {
    lockout: await import("./lockout.js"),
    password: await import("./password.js"),
    superuser: await import("./superuser.js"),
    tokens: await import("../db/refresh-tokens.js"),
    users: await import("../db/users.js"),
  };

  app = await (await import("../app.js")).buildApp();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  (await import("../db/connection.js")).closeDb();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  mod.lockout.resetLockoutForTests();
  db.exec("DELETE FROM users");
  subject = mod.users.createUser(db, {
    username: "alice",
    passwordHash: await mod.password.hashPassword(OLD),
  }).subject;
  consoleCookie = `${mod.superuser.CONSOLE_COOKIE_NAME}=${encodeURIComponent(mod.superuser.openConsoleSession().token)}`;
});

afterEach(() => {
  mod.superuser.resetConsoleSessionsForTests();
});

function signIn(password: string): Promise<LightMyRequestResponse> {
  return app.inject({ method: "POST", url: "/login", payload: { username: "alice", password } });
}

function changePassword(cookie: string): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: "/account/password",
    headers: { cookie },
    payload: { currentPassword: OLD, newPassword: NEW },
  });
}

async function held(
  at: HoldPoint,
  request: () => Promise<LightMyRequestResponse>,
): Promise<{ finish: () => Promise<LightMyRequestResponse> }> {
  const { reached, release } = hold.at(at);
  const answer = request();
  await reached;
  return {
    finish: () => {
      release();
      return answer;
    },
  };
}

async function asConsole(method: "POST" | "DELETE", path: string, payload?: { password: string }): Promise<void> {
  const answer = await app.inject({
    method,
    url: `/console/accounts/${subject}${path}`,
    headers: { cookie: consoleCookie },
    ...(payload && { payload }),
  });
  expect(answer.statusCode).toBe(200);
}

function cookieFrom(answer: LightMyRequestResponse, name: string): string {
  const cookies = [answer.headers["set-cookie"] ?? []].flat().map((value) => value.split(";")[0] ?? "");
  return cookies.find((pair) => pair.startsWith(`${name}=`) && pair !== `${name}=`) ?? "";
}

async function openAccountPage(): Promise<string> {
  return cookieFrom(await signIn(OLD), "ward_session");
}

/** What a browser sends to an address under /refresh: the refresh cookie an earlier answer set there. */
function sendFromBrowserOf(
  answer: LightMyRequestResponse,
  path: "/refresh" | "/refresh/login" | "/refresh/logout",
  password?: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: path,
    headers: { cookie: cookieFrom(answer, "ward_refresh") },
    ...(password !== undefined && { payload: { username: "alice", password } }),
  });
}

function liveTokens(): number {
  return mod.tokens.listLiveTokensForSubject(db, subject).length;
}

it.each(BOTH_WAITS)(
  "NoSessionFromAnOldPassword: a new password from the console wins over a sign-in during %s",
  async (at) => {
    const signingIn = await held(at, () => signIn(OLD));

    await asConsole("POST", "/password", { password: FROM_THE_CONSOLE });
    const answer = await signingIn.finish();

    expect(answer.statusCode).toBe(401);
    expect(answer.json()).toEqual({ error: "invalid_credentials" });
    expect(answer.headers["set-cookie"]).toBeUndefined();
    expect(liveTokens()).toBe(0);
    expect((await signIn(FROM_THE_CONSOLE)).statusCode).toBe(200);
  },
);

it("NoSessionFromBeforeADisable: a sign-in begun before a disable opens nothing, also after the enable", async () => {
  const signingIn = await held("the signature", () => signIn(OLD));

  await asConsole("POST", "/disable");
  const answer = await signingIn.finish();
  await asConsole("POST", "/enable");

  expect(answer.statusCode).toBe(403);
  expect(answer.json()).toEqual({ error: "account_disabled" });
  expect(liveTokens()).toBe(0);
});

it("a sign-in whose account is deleted meanwhile is refused like an unknown username", async () => {
  const signingIn = await held("the signature", () => signIn(OLD));

  await asConsole("DELETE", "");
  const answer = await signingIn.finish();

  expect(answer.statusCode).toBe(401);
  expect(answer.json()).toEqual({ error: "invalid_credentials" });
});

it.each(BOTH_WAITS)(
  "ANewPasswordIsNotUndone: a new password from the console wins over the account's own change during %s",
  async (at) => {
    const cookie = await openAccountPage();
    const changing = await held(at, () => changePassword(cookie));

    await asConsole("POST", "/password", { password: FROM_THE_CONSOLE });
    const answer = await changing.finish();

    expect(answer.statusCode).toBe(401);
    expect(answer.json()).toEqual({ error: "invalid_credentials" });
    expect(liveTokens()).toBe(0);
    expect((await signIn(NEW)).statusCode).toBe(401);
    expect((await signIn(FROM_THE_CONSOLE)).statusCode).toBe(200);
  },
);

it("AnEndedSessionOpensNoOther: a session the console ends changes no password", async () => {
  const cookie = await openAccountPage();
  const changing = await held("the signature", () => changePassword(cookie));

  await asConsole("POST", "/sessions/revoke");
  const answer = await changing.finish();

  expect(answer.statusCode).toBe(401);
  expect(answer.json()).toEqual({ error: "unauthorized" });
  expect(liveTokens()).toBe(0);
  expect((await signIn(NEW)).statusCode).toBe(401);
  expect((await signIn(OLD)).statusCode).toBe(200);
});

it("AnEndedSessionOpensNoOther: a session ended by 'Sign out my other devices' changes no password", async () => {
  const mine = await openAccountPage();
  const other = await openAccountPage();
  const changing = await held("the signature", () => changePassword(other));

  const pressed = await app.inject({
    method: "POST",
    url: "/account/sessions/revoke-others",
    headers: { cookie: mine },
  });
  expect(pressed.json()).toMatchObject({ revoked: 1 });
  const answer = await changing.finish();

  expect(answer.statusCode).toBe(401);
  expect(answer.json()).toEqual({ error: "unauthorized" });
  const myPage = await app.inject({ method: "GET", url: "/account", headers: { cookie: mine } });
  expect(myPage.statusCode).toBe(200);
  expect((await signIn(NEW)).statusCode).toBe(401);
  expect((await signIn(OLD)).statusCode).toBe(200);
});

it("NoOtherSessionOfThisBrowser: two sign-ins and one sign-out in a browser leave no session", async () => {
  const first = await signIn(OLD);
  const second = await sendFromBrowserOf(first, "/refresh/login", OLD);
  expect(second.statusCode).toBe(200);
  expect(liveTokens()).toBe(1);

  await sendFromBrowserOf(second, "/refresh/logout");

  expect(liveTokens()).toBe(0);
  expect((await sendFromBrowserOf(first, "/refresh")).statusCode).toBe(401);
});

it("a wrong password at the second sign-in leaves the first session working", async () => {
  const first = await signIn(OLD);

  const second = await sendFromBrowserOf(first, "/refresh/login", "not-the-password");

  expect(second.statusCode).toBe(401);
  expect(second.headers["set-cookie"]).toBeUndefined();
  expect((await sendFromBrowserOf(first, "/refresh")).statusCode).toBe(200);
});

it("a sign-in that is refused in its last step ends nothing", async () => {
  const bob = mod.users.createUser(db, { username: "bob", passwordHash: await mod.password.hashPassword(OLD) }).subject;
  const bobs = await app.inject({ method: "POST", url: "/login", payload: { username: "bob", password: OLD } });
  const signingIn = await held("the signature", () => sendFromBrowserOf(bobs, "/refresh/login", OLD));

  await asConsole("POST", "/disable");
  const answer = await signingIn.finish();

  expect(answer.statusCode).toBe(403);
  expect(mod.tokens.listLiveTokensForSubject(db, bob)).toHaveLength(1);
});
