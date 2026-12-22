import type Database from "better-sqlite3";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

// The steps of .claude/skills/verify-sessions/Sessions.tla on the real routes and a real SQLite file. A refresh waits
// once, for the access token's signature, before its transaction. "hold" keeps it there while something else happens.

const hold = vi.hoisted(() => ({ until: undefined as Promise<void> | undefined, reached: () => {} }));

vi.mock("../tokens/service.js", async (original) => {
  const real = await original<typeof import("../tokens/service.js")>();
  return {
    ...real,
    mintAccessToken: async (...args: Parameters<typeof real.mintAccessToken>) => {
      const minted = await real.mintAccessToken(...args);
      const { until } = hold;
      hold.until = undefined;
      if (until !== undefined) {
        hold.reached();
        await until;
      }
      return minted;
    },
  };
});

let dir: string;
let db: Database.Database;
let app: FastifyInstance;
let subject: string;
let consoleCookie: string;

let mod: {
  refresh: typeof import("./refresh.js");
  superuser: typeof import("./superuser.js");
  tokens: typeof import("../db/refresh-tokens.js");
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
    refresh: await import("./refresh.js"),
    superuser: await import("./superuser.js"),
    tokens: await import("../db/refresh-tokens.js"),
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
  db.exec("DELETE FROM users");
  subject = (await import("../db/test-support.js")).seedUser(db, "alice").subject;
  consoleCookie = `${mod.superuser.CONSOLE_COOKIE_NAME}=${encodeURIComponent(mod.superuser.openConsoleSession().token)}`;
});

afterEach(() => {
  mod.superuser.resetConsoleSessionsForTests();
});

function openSession(): { token: string; familyId: string } {
  const issued = mod.refresh.issueRefreshToken(db, subject);
  return { token: issued.token, familyId: issued.row.family_id };
}

function refresh(token: string): Promise<LightMyRequestResponse> {
  return app.inject({ method: "POST", url: "/refresh", payload: { refreshToken: token } });
}

async function heldRefresh(token: string): Promise<{ finish: () => Promise<LightMyRequestResponse> }> {
  let release = (): void => {};
  const reached = new Promise<void>((resolve) => {
    hold.reached = resolve;
  });
  hold.until = new Promise<void>((resolve) => {
    release = resolve;
  });
  const answer = refresh(token);
  await reached;
  return {
    finish: () => {
      release();
      return answer;
    },
  };
}

function asConsole(method: "POST" | "DELETE", path: string): Promise<LightMyRequestResponse> {
  return app.inject({ method, url: `/console/accounts/${subject}${path}`, headers: { cookie: consoleCookie } });
}

function signOut(token: string): Promise<LightMyRequestResponse> {
  return app.inject({ method: "POST", url: "/refresh/logout", payload: { refreshToken: token } });
}

function nextToken(answer: LightMyRequestResponse): string {
  const cookie = [answer.headers["set-cookie"] ?? []].flat().find((value) => value.startsWith("ward_refresh="));
  return /^ward_refresh=([^;]*)/.exec(cookie ?? "")?.[1] ?? "";
}

function liveTokens(): number {
  return mod.tokens.listLiveTokensForSubject(db, subject).length;
}

function elevenSecondsPass(): void {
  db.exec(`UPDATE refresh_tokens
              SET issued_at = strftime('%Y-%m-%dT%H:%M:%fZ', issued_at, '-11 seconds'),
                  used_at = strftime('%Y-%m-%dT%H:%M:%fZ', used_at, '-11 seconds')`);
}

const endings: ReadonlyArray<{ how: string; end: (session: { token: string; familyId: string }) => Promise<void> }> = [
  {
    how: "a sign-out",
    end: async ({ token }) => {
      expect((await signOut(token)).statusCode).toBe(204);
    },
  },
  {
    how: "the console ending that session",
    end: async ({ familyId }) => {
      expect((await asConsole("DELETE", `/sessions/${familyId}`)).json()).toMatchObject({ changed: true });
    },
  },
  {
    how: "the console ending every session",
    end: async () => {
      expect((await asConsole("POST", "/sessions/revoke")).json()).toMatchObject({ changed: true });
    },
  },
  {
    how: "the account being disabled and enabled again",
    end: async () => {
      expect((await asConsole("POST", "/disable")).statusCode).toBe(200);
      expect((await asConsole("POST", "/enable")).json()).toMatchObject({ changed: true });
    },
  },
];

it.each(endings)("AnEndedSessionStaysEnded: $how wins over a refresh that was under way", async ({ end }) => {
  const session = openSession();
  const held = await heldRefresh(session.token);

  await end(session);
  const answer = await held.finish();

  expect(answer.statusCode).toBe(401);
  expect(nextToken(answer)).toBe("");
  expect(liveTokens()).toBe(0);
});

it("ASignOutIsNotUndone: a sign-out that shows the old token ends the one that just replaced it", async () => {
  const { token } = openSession();
  const next = nextToken(await refresh(token));

  await signOut(token);

  expect(liveTokens()).toBe(0);
  expect((await refresh(next)).statusCode).toBe(401);
});

it("OneUsableToken: two tabs with one token get one new token, and the slower tab loses no cookie", async () => {
  const { token } = openSession();
  const slower = await heldRefresh(token);

  const faster = await refresh(token);
  const refused = await slower.finish();

  expect(faster.statusCode).toBe(200);
  expect(refused.statusCode).toBe(401);
  expect(refused.headers["set-cookie"]).toBeUndefined();
  expect(liveTokens()).toBe(1);
  expect((await refresh(nextToken(faster))).statusCode).toBe(200);
});

it("ALateSpentTokenEndsItsSession: a spent token shown after the ten seconds leaves nothing usable", async () => {
  const { token } = openSession();
  const next = nextToken(await refresh(token));
  elevenSecondsPass();

  expect((await refresh(token)).statusCode).toBe(401);

  expect(liveTokens()).toBe(0);
  expect((await refresh(next)).statusCode).toBe(401);
});
