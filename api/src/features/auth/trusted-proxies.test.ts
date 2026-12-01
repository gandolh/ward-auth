import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const PROXY = "10.87.92.3";
const STRANGER = "172.19.0.3";

let dir: string;
let app: FastifyInstance;
let db: Database.Database;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-trusted-proxies-"));

  process.env["PORT"] = "8797";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "unused.db");
  process.env["WARD_ADMIN_USERNAME"] = "test-superuser";
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = "https://example.com";
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = join(dir, "outbox");
  process.env["WARD_MAIL_FROM"] = "ward@example.com";
  process.env["WARD_TRUSTED_PROXIES"] = "10.87.92.0/24, fd00:87:92::/64";

  const config = await import("../../config.js");
  const { generateSigningKeyFile } = await import("../../tokens/keygen.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  const { freshDb } = await import("../../db/test-support.js");
  db = freshDb();

  const { authRoutes } = await import("./routes.js");
  const { consoleRoutes } = await import("../console/index.js");
  const { testFastify } = await import("../../testing/fastify.js");
  app = await testFastify({ logger: false });
  await app.register(authRoutes, { db });
  await app.register(consoleRoutes, { db });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  db?.close();
  await rm(dir, { recursive: true, force: true });
  delete process.env["WARD_TRUSTED_PROXIES"];
});

beforeEach(async () => {
  const { resetLockoutForTests } = await import("../../auth/lockout.js");
  resetLockoutForTests();
});

function badLogin(peer: string, forwardedFor: string, username: string) {
  return app.inject({
    method: "POST",
    url: "/login",
    remoteAddress: peer,
    headers: { "x-forwarded-for": forwardedFor },
    payload: { username, password: "wrong-password" },
  });
}

describe("a proxy inside WARD_TRUSTED_PROXIES", () => {
  it("gives every forwarded caller its own budget", async () => {
    for (let caller = 1; caller <= 6; caller += 1) {
      const response = await badLogin(PROXY, `198.51.100.${caller}`, `user-${caller}`);
      expect(response.statusCode, `caller ${caller}`).toBe(401);
    }

    const seventh = await badLogin(PROXY, "198.51.100.7", "user-7");
    expect(seventh.statusCode).toBe(401);
  });

  it("still locks out one caller, and a spoofed first element does not help", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await badLogin(PROXY, `203.0.113.${attempt}, 198.51.100.50`, "alice");
      expect(response.statusCode).toBe(401);
    }

    const sixth = await badLogin(PROXY, "203.0.113.99, 198.51.100.50", "alice");
    expect(sixth.statusCode).toBe(429);
  });

  it("matches the proxy as an IPv4-mapped peer and over IPv6", async () => {
    for (let caller = 1; caller <= 6; caller += 1) {
      const peer = caller % 2 === 0 ? `::ffff:${PROXY}` : "fd00:87:92::3";
      expect((await badLogin(peer, `198.51.100.${caller}`, "bob")).statusCode).toBe(401);
    }
  });

  it("keys /console/login on the same address /login does", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/console/login",
        remoteAddress: PROXY,
        headers: { "x-forwarded-for": "198.51.100.60" },
        payload: { username: "test-superuser", password: "wrong" },
      });
      expect(response.statusCode).toBe(401);
    }

    const locked = await app.inject({
      method: "POST",
      url: "/console/login",
      remoteAddress: PROXY,
      headers: { "x-forwarded-for": "198.51.100.60" },
      payload: { username: "test-superuser", password: "wrong" },
    });
    expect(locked.statusCode).toBe(429);

    const other = await app.inject({
      method: "POST",
      url: "/console/login",
      remoteAddress: PROXY,
      headers: { "x-forwarded-for": "198.51.100.61" },
      payload: { username: "test-superuser", password: "wrong" },
    });
    expect(other.statusCode).toBe(401);
  });
});

describe("a trusted peer whose last forwarded element is not an address", () => {
  it("is keyed on its socket peer, so names do not each get a budget", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await badLogin(PROXY, `not-an-ip-${attempt}`, `user-${attempt}`);
      expect(response.statusCode).toBe(401);
    }

    expect((await badLogin(PROXY, "not-an-ip-6", "user-6")).statusCode).toBe(429);
    expect((await badLogin(PROXY, "198.51.100.70, not-an-ip", "user-7")).statusCode).toBe(429);

    expect((await badLogin(PROXY, "198.51.100.70", "user-8")).statusCode).toBe(401);
  });

  it("never writes a non-address into a row's ip", async () => {
    const { createUser } = await import("../../db/users.js");
    const { hashPassword } = await import("../../auth/password.js");
    const { listAudit } = await import("../../db/audit-log.js");
    createUser(db, { username: "carol", passwordHash: await hashPassword("carol-password-long") });
    db.exec("DELETE FROM audit_log");

    expect((await badLogin(PROXY, "not-an-ip", "carol")).statusCode).toBe(401);
    const consoleAttempt = await app.inject({
      method: "POST",
      url: "/console/login",
      remoteAddress: PROXY,
      headers: { "x-forwarded-for": "not-an-ip" },
      payload: { username: "test-superuser", password: "wrong" },
    });
    expect(consoleAttempt.statusCode).toBe(401);

    const ips = [
      ...listAudit(db, { action: "session.login_failed" }),
      ...listAudit(db, { action: "console.login.failed" }),
    ].map((row) => (JSON.parse(row.detail!) as { ip: string }).ip);
    expect(ips).toEqual([PROXY, PROXY]);
  });
});

describe("a peer outside WARD_TRUSTED_PROXIES", () => {
  it("is keyed on itself, whatever it forwards", async () => {
    for (let caller = 1; caller <= 5; caller += 1) {
      const response = await badLogin(STRANGER, `198.51.100.${caller}`, `user-${caller}`);
      expect(response.statusCode).toBe(401);
    }

    const sixth = await badLogin(STRANGER, "198.51.100.6", "user-6");
    expect(sixth.statusCode).toBe(429);
  });
});
