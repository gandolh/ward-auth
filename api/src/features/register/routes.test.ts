import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import type Database from "better-sqlite3";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { testFastify } from "../../testing/fastify.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const ORIGIN = "https://ward.test";
const PASSWORD = "a-long-enough-password";
const ADMIN_USERNAME = "test-superuser";

let dir: string;
let outbox: string;
let db: Database.Database;
let app: FastifyInstance;

let mod: {
  register: typeof import("./routes.js");
  auth: typeof import("../auth/index.js");
  lockout: typeof import("../../auth/lockout.js");
  verification: typeof import("../../auth/verification.js");
  password: typeof import("../../auth/password.js");
  apps: typeof import("../../db/apps.js");
  auditLog: typeof import("../../db/audit-log.js");
  grants: typeof import("../../db/grants.js");
  users: typeof import("../../db/users.js");
  testSupport: typeof import("../../db/test-support.js");
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-register-route-"));
  outbox = join(dir, "outbox");

  process.env["PORT"] = "8797";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "unused.db");
  process.env["WARD_ADMIN_USERNAME"] = ADMIN_USERNAME;
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = ORIGIN;
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = outbox;
  process.env["WARD_MAIL_FROM"] = "Ward <ward@gandolh.ro>";

  const config = await import("../../config.js");
  const { generateSigningKeyFile } = await import("../../tokens/keygen.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  mod = {
    register: await import("./routes.js"),
    auth: await import("../auth/index.js"),
    lockout: await import("../../auth/lockout.js"),
    verification: await import("../../auth/verification.js"),
    password: await import("../../auth/password.js"),
    apps: await import("../../db/apps.js"),
    auditLog: await import("../../db/audit-log.js"),
    grants: await import("../../db/grants.js"),
    users: await import("../../db/users.js"),
    testSupport: await import("../../db/test-support.js"),
  };

  db = mod.testSupport.freshDb();
  mod.testSupport.seedApps(db);

  app = await testFastify({ logger: false });
  await app.register(mod.register.registerRoutes, { db });
  await app.register(mod.auth.authRoutes, { db });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  db?.close();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  mod.lockout.resetLockoutForTests();
  await rm(outbox, { recursive: true, force: true });
  db.exec("DELETE FROM users; DELETE FROM audit_log;");
});

async function register(body: Record<string, unknown>, ip = "203.0.113.7"): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: "/register",
    headers: { "x-forwarded-for": ip },
    payload: body,
  });
}

const goodBody = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  app: "prm",
  username: "Alice",
  email: "alice@example.com",
  password: PASSWORD,
  ...overrides,
});

async function outboxMessage(): Promise<{ raw: string; body: string }> {
  const files = await readdir(outbox);
  expect(files).toHaveLength(1);
  const raw = await readFile(join(outbox, files[0]!), "utf8");
  const body = raw
    .replace(/=\r?\n/g, "")
    .replace(/=3D/g, "=")
    .replace(/=3F/g, "?");
  return { raw, body };
}

async function linkFromOutbox(): Promise<string> {
  const { body } = await outboxMessage();
  const match = /https:\/\/\S+/.exec(body);
  expect(match, body).not.toBeNull();
  return match![0];
}

function apiPathFor(link: string): string {
  const url = new URL(link);
  expect(url.origin).toBe(ORIGIN);
  expect(url.pathname).toBe("/verify");
  return `/verify${url.search}`;
}

async function follow(link: string, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> {
  return app.inject({ method: "GET", url: apiPathFor(link), headers });
}

describe("the public_registration flag", () => {
  it("refuses an app whose flag is off", async () => {
    const response = await register(goodBody({ app: "atrium" }));

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "registration_closed" });
    expect(mod.users.countUsers(db)).toBe(0);
    expect(mod.auditLog.listAudit(db)).toHaveLength(0);
  });

  it("answers identically for an app that does not exist", async () => {
    const closed = await register(goodBody({ app: "atrium" }));
    const missing = await register(goodBody({ app: "no-such-app" }), "203.0.113.8");

    expect(missing.statusCode).toBe(closed.statusCode);
    expect(missing.json()).toEqual(closed.json());
  });

  it("accepts an app after the console opens it", async () => {
    mod.apps.setPublicRegistration(db, "newspapper", true, "reader");
    const response = await register(goodBody({ app: "newspapper", username: "Bob" }));

    expect(response.statusCode).toBe(201);
    expect(response.json().role).toBe("reader");
    mod.apps.setPublicRegistration(db, "newspapper", false);
  });
});

describe("a successful registration", () => {
  it("returns the account, the app and the one role it confers", async () => {
    const response = await register(goodBody());

    expect(response.statusCode).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");

    const body = response.json();
    expect(body).toMatchObject({
      username: "Alice",
      email: "alice@example.com",
      emailVerified: false,
      app: "prm",
      role: "user",
      verificationSent: false,
    });
    await outboxMessage();
    expect(body.subject).toMatch(/^[0-9a-f]{32}$/);
    expect(typeof body.verificationExpiresAt).toBe("string");

    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(Object.keys(body).sort()).toEqual([
      "app",
      "email",
      "emailVerified",
      "role",
      "subject",
      "username",
      "verificationExpiresAt",
      "verificationSent",
    ]);
  });

  it("creates the account unverified, with the address stored", async () => {
    await register(goodBody());
    const user = mod.users.findUserByUsername(db, "alice")!;

    expect(user.email).toBe("alice@example.com");
    expect(user.email_verified).toBe(0);
    expect(user.disabled_at).toBeNull();
    expect(user.password_hash).not.toContain(PASSWORD);
    expect(await mod.password.verifyPassword(PASSWORD, user.password_hash)).toBe(true);
  });

  it("holds exactly one grant — that app's baseline role — and nothing in any other app", async () => {
    const subject = (await register(goodBody())).json().subject as string;

    const grants = mod.grants.listGrantsForSubject(db, subject);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ app_slug: "prm", role: "user" });

    const bySlug = mod.grants.grantsBySlug(db, subject);
    expect(bySlug).toEqual({ prm: ["user"] });
    expect(mod.grants.listRolesInApp(db, subject, "atrium")).toEqual([]);
    expect(mod.grants.listRolesInApp(db, subject, "newspapper")).toEqual([]);
  });

  it("records the grant as issued by self-registration, not by the superuser", async () => {
    const subject = (await register(goodBody())).json().subject as string;
    const grant = mod.grants.listGrantsForSubject(db, subject)[0]!;

    expect(mod.grants.SELF_REGISTRATION_ACTOR).toBe("self-registration");
    expect(grant.granted_by).toBe(mod.grants.SELF_REGISTRATION_ACTOR);
    expect(grant.granted_by).not.toBe(mod.grants.SUPERUSER_ACTOR);
    expect(grant.granted_by).not.toMatch(/^[0-9a-f]{32}$/);
  });

  it("writes both audit rows: where the account came from, and who granted it", async () => {
    const subject = (await register(goodBody())).json().subject as string;
    const audit = mod.auditLog.listAudit(db);

    const registered = audit.find((row) => row.action === "user.register")!;
    expect(registered).toMatchObject({
      actor_kind: "account",
      actor_subject: subject,
      actor_label: "Alice",
      target_kind: "user",
      target_id: subject,
    });
    expect(JSON.parse(registered.detail!)).toMatchObject({ app: "prm", role: "user" });

    const granted = audit.find((row) => row.action === "grant.create")!;
    expect(granted).toMatchObject({
      actor_kind: "system",
      actor_subject: null,
      actor_label: "registration",
      target_kind: "grant",
      target_id: mod.auditLog.grantTargetId(subject, "prm", "user"),
    });
    expect(mod.auditLog.parseGrantTargetId(granted.target_id!)).toEqual({
      subject,
      appSlug: "prm",
      role: "user",
    });
  });
});

describe("refusals that are not the flag", () => {
  it("answers password_too_short below MIN_PASSWORD_LENGTH, not a generic error", async () => {
    const response = await register(goodBody({ password: "short" }));

    expect(mod.password.MIN_PASSWORD_LENGTH).toBe(8);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "password_too_short" });
    expect(mod.users.countUsers(db)).toBe(0);
  });

  it("answers password_too_long above the ceiling", async () => {
    const response = await register(goodBody({ password: "x".repeat(2000) }));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "password_too_long" });
  });

  it("answers invalid_request for a malformed body, and does not spend budget", async () => {
    for (const body of [
      {},
      { app: "prm", username: "Alice", password: PASSWORD },
      { app: "prm", username: "Alice", email: "not-an-address", password: PASSWORD },
      { app: "prm", username: "  ", email: "a@b.co", password: PASSWORD },
      { app: "prm", username: "bad\u200bname", email: "a@b.co", password: PASSWORD },
    ]) {
      const response = await register(body, "198.51.100.4");
      expect(response.statusCode, JSON.stringify(body)).toBe(400);
      expect(response.json()).toEqual({ error: "invalid_request" });
    }

    const good = await register(goodBody(), "198.51.100.4");
    expect(good.statusCode).toBe(201);
  });
});

describe("username collisions — the ordinary case, not an edge case", () => {
  it("answers 409 username_taken, in any casing", async () => {
    expect((await register(goodBody())).statusCode).toBe(201);

    const again = await register(goodBody({ username: "ALICE", email: "other@example.com" }));
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "username_taken" });
    expect(mod.users.countUsers(db)).toBe(1);
  });

  it("answers identically whether the holder is verified, disabled or owner-issued", async () => {
    const owner = mod.testSupport.seedUser(db, "Owner");
    mod.users.setDisabled(db, owner.subject, true);
    const verified = mod.testSupport.seedUser(db, "Verified", "v@example.com");
    mod.users.markEmailVerified(db, verified.subject, "v@example.com");

    const answers = await Promise.all(
      ["Owner", "Verified"].map((name, index) => register(goodBody({ username: name }), `198.51.100.${20 + index}`)),
    );

    for (const response of answers) {
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: "username_taken" });
    }
  });

  it("refuses the break-glass username without admitting that is why", async () => {
    const response = await register(goodBody({ username: ADMIN_USERNAME }));
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "username_taken" });
    expect(mod.users.findUserByUsername(db, ADMIN_USERNAME)).toBeUndefined();
  });

  it("answers 409 username_taken for a name that reads the same as an existing one", async () => {
    expect((await register(goodBody({ username: "alice" }))).statusCode).toBe(201);

    const lookalikes = ["аlice", "ａlice", "alice͏", "aliceㅤ", "alice⠀", "alice️"];
    for (const [index, username] of lookalikes.entries()) {
      const response = await register(goodBody({ username, email: "other@example.com" }), `198.51.100.${40 + index}`);
      expect(response.statusCode, JSON.stringify(username)).toBe(409);
      expect(response.json()).toEqual({ error: "username_taken" });
    }
    expect(mod.users.countUsers(db)).toBe(1);
  });

  it("answers 409 username_taken for a capital I standing in for l, and a zero for o", async () => {
    expect((await register(goodBody({ username: "alice" }))).statusCode).toBe(201);
    expect((await register(goodBody({ username: "bob", email: "bob@example.com" }), "198.51.100.70")).statusCode).toBe(
      201,
    );

    for (const [index, username] of ["AIice", "b0b", "\u0430lice"].entries()) {
      const response = await register(goodBody({ username, email: "other@example.com" }), `198.51.100.${71 + index}`);
      expect(response.statusCode, JSON.stringify(username)).toBe(409);
      expect(response.json()).toEqual({ error: "username_taken" });
    }
    expect(mod.users.countUsers(db)).toBe(2);
  });

  it("refuses a name that reads the same as the break-glass username, with the same answer", async () => {
    for (const [index, username] of ["tеst-superuser", "test-superuser͏", "ｔest-superuser"].entries()) {
      const response = await register(goodBody({ username }), `198.51.100.${50 + index}`);
      expect(response.statusCode, JSON.stringify(username)).toBe(409);
      expect(response.json()).toEqual({ error: "username_taken" });
    }
    expect(mod.users.countUsers(db)).toBe(0);
  });

  it("registers an unrelated name beside an existing one", async () => {
    expect((await register(goodBody({ username: "alice" }))).statusCode).toBe(201);

    const response = await register(goodBody({ username: "bob", email: "bob@example.com" }), "198.51.100.60");
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ username: "bob" });
    expect(mod.users.countUsers(db)).toBe(2);
  });

  it("never says an email is already registered", async () => {
    expect((await register(goodBody())).statusCode).toBe(201);

    const second = await register(goodBody({ username: "Bob", email: "alice@example.com" }), "198.51.100.5");
    expect(second.statusCode).toBe(201);
    expect(mod.users.findUsersByEmail(db, "alice@example.com")).toHaveLength(2);
  });
});

describe("the file transport, end to end, with no SMTP credentials", () => {
  it("writes a real message whose link verifies the address exactly once", async () => {
    const subject = (await register(goodBody())).json().subject as string;

    const { raw } = await outboxMessage();
    expect(raw).toContain("From: Ward <ward@gandolh.ro>");
    expect(raw).toContain("To: alice@example.com");
    expect(raw).toContain("Subject: Confirm your email address for Public Resource Map");

    const link = await linkFromOutbox();
    expect(link.startsWith(`${ORIGIN}/verify?token=`)).toBe(true);
    expect(new URL(link).searchParams.get("token")).toMatch(/^[0-9a-f]{64}$/);

    const first = await follow(link);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ verified: true });
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(first.headers["referrer-policy"]).toBe("no-referrer");

    const user = mod.users.findUserBySubject(db, subject)!;
    expect(user.email_verified).toBe(1);
    expect(user.email).toBe("alice@example.com");

    const replay = await follow(link);
    expect(replay.statusCode).toBe(400);
    expect(replay.json()).toEqual({ error: "invalid_token" });
    expect(mod.users.findUserBySubject(db, subject)!.email_verified).toBe(1);
  });

  it("refuses an expired link and says so, distinctly", async () => {
    const subject = (await register(goodBody())).json().subject as string;

    const stale = mod.verification.issueEmailVerification(db, {
      subject,
      email: "alice@example.com",
      now: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });

    const response = await follow(`${ORIGIN}/verify?token=${stale.token}`);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "expired_token" });
    expect(mod.users.findUserBySubject(db, subject)!.email_verified).toBe(0);
  });

  it("tells a browser an expired link is not replaceable yet", async () => {
    const subject = (await register(goodBody())).json().subject as string;
    const stale = mod.verification.issueEmailVerification(db, {
      subject,
      email: "alice@example.com",
      now: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });

    const page = await follow(`${ORIGIN}/verify?token=${stale.token}`, { accept: "text/html" });

    expect(page.statusCode).toBe(400);
    expect(page.body).toContain("Ward cannot send a new one yet.");
    expect(page.body).not.toContain("ask for a new one");
  });

  it("refuses a token that is not one at all", async () => {
    for (const query of ["", "?token=", "?token=nope", `?token=${"z".repeat(64)}`]) {
      const response = await app.inject({ method: "GET", url: `/verify${query}` });
      expect(response.statusCode, query).toBe(400);
      expect(response.json()).toEqual({ error: "invalid_request" });
    }
  });

  it("has no HEAD route, so a link previewer cannot burn the token", async () => {
    const subject = (await register(goodBody())).json().subject as string;
    const link = await linkFromOutbox();

    const head = await app.inject({ method: "HEAD", url: apiPathFor(link) });
    expect(head.statusCode).toBe(404);
    expect(mod.users.findUserBySubject(db, subject)!.email_verified).toBe(0);

    expect((await follow(link)).statusCode).toBe(200);
  });

  it("answers a browser with a page and an API client with JSON", async () => {
    await register(goodBody());
    const link = await linkFromOutbox();

    const page = await follow(link, {
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.body).toContain("<h1>Email confirmed</h1>");
    expect(page.body).toContain("<title>Email confirmed</title>");
    expect(page.body).toContain('<meta name="referrer" content="no-referrer">');
    expect(page.body).toContain('<meta name="color-scheme" content="light">');
    expect(page.body).toContain('localStorage.getItem("ward.theme")');
    expect(page.body).toContain(':root[data-theme="dark"]');
    expect(page.body).not.toContain("alice@example.com");
    expect(page.body).not.toContain(new URL(link).searchParams.get("token")!);
  });
});

describe("the verification token never reaches the log", () => {
  it("redacts the query string from the incoming-request line", async () => {
    const subject = (await register(goodBody())).json().subject as string;
    const link = await linkFromOutbox();
    const token = new URL(link).searchParams.get("token")!;

    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, callback): void {
        lines.push(chunk.toString("utf8"));
        callback();
      },
    });

    const logged = await testFastify({ logger: { level: "info", stream } });
    await logged.register(mod.register.registerRoutes, { db });
    await logged.ready();

    const response = await logged.inject({ method: "GET", url: `/verify?token=${token}` });
    expect(response.statusCode).toBe(200);
    await logged.close();

    const output = lines.join("");
    expect(output).toContain("incoming request");
    expect(output).toContain('"url":"/verify?<redacted>"');
    expect(output).not.toContain(token);
    expect(mod.users.findUserBySubject(db, subject)!.email_verified).toBe(1);
  });
});

describe("rate limiting", () => {
  it("throttles a registration flood from one address", async () => {
    const flood = "198.51.100.77";

    for (let i = 0; i < mod.lockout.LOCKOUT_MAX_FAILURES; i += 1) {
      const response = await register(goodBody({ username: `flood-${i}`, email: `flood-${i}@example.com` }), flood);
      expect(response.statusCode, `attempt ${i}`).toBe(201);
    }

    const refused = await register(goodBody({ username: "flood-last", email: "last@example.com" }), flood);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ error: "too_many_attempts" });
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    expect(mod.users.findUserByUsername(db, "flood-last")).toBeUndefined();

    const elsewhere = await register(goodBody({ username: "elsewhere", email: "e@example.com" }), "198.51.100.78");
    expect(elsewhere.statusCode).toBe(201);
  });

  it("does not spend the /login budget", async () => {
    const shared = "198.51.100.99";
    mod.users.createUser(db, {
      username: "Existing",
      passwordHash: await mod.password.hashPassword(PASSWORD),
    });

    for (let i = 0; i <= mod.lockout.LOCKOUT_MAX_FAILURES; i += 1) {
      await register(goodBody({ username: `f${i}`, email: `f${i}@example.com` }), shared);
    }
    expect((await register(goodBody({ username: "z" }), shared)).statusCode).toBe(429);

    const login = await app.inject({
      method: "POST",
      url: "/login",
      headers: { "x-forwarded-for": shared },
      payload: { username: "existing", password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json().username).toBe("Existing");
  });
});
