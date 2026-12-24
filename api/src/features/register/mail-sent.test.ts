import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { testFastify } from "../../testing/fastify.js";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("../../mail/transport.js", () => ({
  sendMail: () => Promise.resolve({ kind: "smtp", messageId: "m" }),
}));

let dir: string;
let db: Database.Database;
let app: FastifyInstance;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-register-mailsent-"));

  process.env["PORT"] = "8799";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "unused.db");
  process.env["WARD_ADMIN_USERNAME"] = "test-superuser";
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = "https://ward.test";
  process.env["WARD_MAIL_TRANSPORT"] = "smtp";
  process.env["WARD_SMTP_HOST"] = "smtp.invalid";
  process.env["WARD_SMTP_PORT"] = "587";
  process.env["WARD_SMTP_USER"] = "ward";
  process.env["WARD_SMTP_PASSWORD"] = "unused";
  process.env["WARD_MAIL_FROM"] = "ward@ward.test";

  const { registerRoutes } = await import("./routes.js");
  const { freshDb, seedApps } = await import("../../db/test-support.js");

  db = freshDb();
  seedApps(db);

  app = await testFastify({ logger: false });
  await app.register(registerRoutes, { db });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  db?.close();
  await rm(dir, { recursive: true, force: true });
});

it("reports the mail as sent when a mail server took it", async () => {
  const response = await app.inject({
    method: "POST",
    url: "/register",
    headers: { "x-forwarded-for": "203.0.113.45" },
    payload: {
      app: "prm",
      username: "Alice",
      email: "alice@example.com",
      password: "a-long-enough-password",
    },
  });

  expect(response.statusCode).toBe(201);
  expect(response.json()).toMatchObject({ email: "alice@example.com", verificationSent: true });
});
