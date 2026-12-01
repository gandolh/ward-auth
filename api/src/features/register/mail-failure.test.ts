import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { testFastify } from "../../testing/fastify.js";
import { afterAll, beforeAll, expect, it } from "vitest";

const PASSWORD = "a-long-enough-password";

let dir: string;
let db: Database.Database;
let app: FastifyInstance;
let mod: {
  register: typeof import("./routes.js");
  auditLog: typeof import("../../db/audit-log.js");
  grants: typeof import("../../db/grants.js");
  users: typeof import("../../db/users.js");
  testSupport: typeof import("../../db/test-support.js");
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-register-mailfail-"));

  const blocker = join(dir, "not-a-directory");
  await writeFile(blocker, "");

  process.env["PORT"] = "8798";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "unused.db");
  process.env["WARD_ADMIN_USERNAME"] = "test-superuser";
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = "https://ward.test";
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = join(blocker, "outbox");
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";

  mod = {
    register: await import("./routes.js"),
    auditLog: await import("../../db/audit-log.js"),
    grants: await import("../../db/grants.js"),
    users: await import("../../db/users.js"),
    testSupport: await import("../../db/test-support.js"),
  };

  db = mod.testSupport.freshDb();
  mod.testSupport.seedApps(db);

  app = await testFastify({ logger: false });
  await app.register(mod.register.registerRoutes, { db });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  db?.close();
  await rm(dir, { recursive: true, force: true });
});

it("still registers the account, reports that the mail did not go, and audits it", async () => {
  const response = await app.inject({
    method: "POST",
    url: "/register",
    headers: { "x-forwarded-for": "203.0.113.44" },
    payload: {
      app: "prm",
      username: "Alice",
      email: "alice@example.com",
      password: PASSWORD,
    },
  });

  expect(response.statusCode).toBe(201);
  expect(response.json()).toMatchObject({
    username: "Alice",
    emailVerified: false,
    app: "prm",
    role: "user",
    verificationSent: false,
  });

  const user = mod.users.findUserByUsername(db, "alice")!;
  expect(user.email_verified).toBe(0);
  expect(mod.grants.grantsBySlug(db, user.subject)).toEqual({ prm: ["user"] });

  const failure = mod.auditLog.listAudit(db).find((row) => row.action === "user.verification_mail_failed")!;
  expect(failure).toMatchObject({
    actor_kind: "system",
    actor_subject: null,
    actor_label: "registration",
    target_kind: "user",
    target_id: user.subject,
  });
  expect(JSON.parse(failure.detail!)).toEqual({ transport: "file" });
});
