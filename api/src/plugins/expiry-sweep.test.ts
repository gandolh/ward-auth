import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TEN_MINUTES_MS = 10 * 60 * 1000;
const ORIGIN = "https://ward.test";

let dir: string;
let app: FastifyInstance | undefined;
let db: Database.Database;
let subject: string;
let closeDb: () => void;
const written: string[] = [];
const write = process.stdout.write;

/** Ward's own modules, read again so each case gets its own config and database. */
async function prepare(issuer: string | undefined) {
  vi.resetModules();
  vi.stubEnv("PORT", "8798");
  vi.stubEnv("HOST", "127.0.0.1");
  vi.stubEnv("WARD_DB_PATH", join(dir, "ward.db"));
  vi.stubEnv("WARD_ADMIN_USERNAME", "break-glass");
  vi.stubEnv("WARD_ADMIN_PASSWORD", "a-long-random-break-glass-password");
  vi.stubEnv("WARD_SIGNING_KEY_PATH", join(dir, "signing-key.pem"));
  vi.stubEnv("WARD_PUBLIC_ORIGIN", ORIGIN);
  vi.stubEnv("WARD_MAIL_TRANSPORT", "file");
  vi.stubEnv("WARD_MAIL_FILE_DIR", join(dir, "mail"));
  vi.stubEnv("WARD_MAIL_FROM", "ward@example.com");
  vi.stubEnv("WARD_OIDC_ISSUER", issuer);
  vi.stubEnv("WARD_UI_URL", `${ORIGIN}/ward`);

  const config = await import("../config.js");
  await (await import("../tokens/keygen.js")).generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);
  const connection = await import("../db/connection.js");
  closeDb = connection.closeDb;
  db = await connection.getDb();
  (await import("../db/migrate.js")).runMigrations(db);
  subject = (await import("../db/users.js")).createUser(db, {
    username: "alice",
    passwordHash: "not-a-real-hash",
    email: "alice@example.test",
  }).subject;
  (await import("../db/apps.js")).createApp(db, { slug: "atrium", name: "Atrium" });
  return (await import("../app.js")).buildApp;
}

/** One row of each kind that runs out `seconds` from now, all named `name`. */
function addRows(name: string, seconds: number): void {
  const epoch = Math.floor(Date.now() / 1000) + seconds;
  const iso = new Date(Date.now() + seconds * 1000).toISOString();
  db.prepare("INSERT INTO refresh_tokens (token_hash, subject, family_id, expires_at) VALUES (?, ?, ?, ?)").run(
    name,
    subject,
    name,
    iso,
  );
  db.prepare(
    `INSERT INTO verification_tokens (id, subject, purpose, email, token_hash, expires_at)
     VALUES (?, ?, 'email_verify', 'alice@example.test', ?, ?)`,
  ).run(name, subject, name, iso);
  db.prepare("INSERT INTO oidc_payloads (model, id, payload, expires_at) VALUES ('Session', ?, '{}', ?)").run(
    name,
    epoch,
  );
  db.prepare(
    `INSERT INTO oidc_authorizations (grant_id, client_id, subject, family_id, role, expires_at)
     VALUES (?, 'atrium', ?, ?, 'admin', ?)`,
  ).run(name, subject, name, epoch);
}

function rows(): Record<string, string[]> {
  const names = (sql: string) => db.prepare<[], string>(sql).pluck().all();
  return {
    sessions: names("SELECT token_hash FROM refresh_tokens ORDER BY 1"),
    confirmations: names("SELECT token_hash FROM verification_tokens ORDER BY 1"),
    payloads: names("SELECT id FROM oidc_payloads ORDER BY 1"),
    authorizations: names("SELECT grant_id FROM oidc_authorizations ORDER BY 1"),
  };
}

const only = (...names: string[]) => ({
  sessions: names,
  confirmations: names,
  payloads: names,
  authorizations: names,
});

const logged = (message: string) =>
  written
    .join("")
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as { msg: string; level: number })
    .filter((line) => line.msg === message);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-sweep-"));
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  written.length = 0;
  // pino writes through process.stdout.write when it was replaced before the logger was made
  process.stdout.write = ((...args: Parameters<typeof write>) => {
    written.push(String(args[0]));
    return true;
  }) as typeof write;
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  process.stdout.write = write;
  closeDb();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe("expired rows", () => {
  it.each([
    ["with the sign-in provider", `${ORIGIN}/ward-api/oidc`],
    ["without it", undefined],
  ])("go at the start and keep the rest, %s", async (_, issuer) => {
    const buildApp = await prepare(issuer);
    addRows("expired", -1);
    addRows("live", 60 * 60);

    app = await buildApp();
    await app.ready();

    expect(rows()).toEqual(only("live"));
    expect(logged("swept expired rows")).toMatchObject([{ sessionTokens: 1, confirmations: 1, signInRows: 2 }]);
  });

  it("leave a spent token of a session that is not over, so showing it late still ends the session", async () => {
    const buildApp = await prepare(undefined);
    const { issueRefreshToken, rotateRefreshToken } = await import("../auth/refresh.js");
    const { token } = issueRefreshToken(db, subject);
    rotateRefreshToken(db, token);

    app = await buildApp();
    await app.ready();

    expect(rotateRefreshToken(db, token, new Date(Date.now() + 11_000))).toMatchObject({ status: "reuse_detected" });
  });

  it("go every ten minutes after, until the server closes", async () => {
    app = await (await prepare(undefined))();
    await app.ready();
    expect(logged("swept expired rows")).toEqual([]);

    addRows("soon", 60);
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS - 1);
    expect(rows()).toEqual(only("soon"));
    await vi.advanceTimersByTimeAsync(1);
    expect(rows()).toEqual(only());

    await app.close();
    addRows("late", -1);
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rows()).toEqual(only("late"));
  });

  it("are tried again after a sweep that failed", async () => {
    const buildApp = await prepare(undefined);
    addRows("expired", -1);
    db.exec("ALTER TABLE oidc_payloads RENAME TO oidc_payloads_away");
    app = await buildApp();
    await app.ready();
    expect(logged("expiry sweep failed")).toMatchObject([{ level: 40 }]);

    db.exec("ALTER TABLE oidc_payloads_away RENAME TO oidc_payloads");
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rows()).toEqual(only());
  });
});
