import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { testFastify } from "../../testing/fastify.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { listApps } from "../../db/apps.js";
import { listAudit } from "../../db/audit-log.js";
import { grantRole, listGrantsForSubject, SUPERUSER_ACTOR } from "../../db/grants.js";
import { newFamilyId } from "../../db/refresh-tokens.js";
import { findUserByUsername } from "../../db/users.js";
import { freshDb, seedApps, seedUser } from "../../db/test-support.js";
import { generateSigningKeyFile } from "../../tokens/keygen.js";
import { adminAccountsRoutes } from "./accounts.js";
import { adminAppsRoutes } from "./apps.js";
import { adminAuditRoutes } from "./audit.js";
import { adminGrantsRoutes } from "./grants.js";
import { adminSessionsRoutes } from "./sessions.js";

let dir: string;
let db: Database.Database;
let app: FastifyInstance;
let accessToken: string;
let subject: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-admin-gate-"));

  process.env["PORT"] = "8799";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "ward.db");
  process.env["WARD_ADMIN_USERNAME"] = "break-glass";
  process.env["WARD_ADMIN_PASSWORD"] = "a-long-random-break-glass-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = "https://gandolh.ro";
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = "api/mail-outbox";
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";

  const config = await import("../../config.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  db = freshDb();
  seedApps(db);

  subject = seedUser(db, "cristian").subject;
  const roles = ["user", "admin", "owner"];
  const seeded = listApps(db);
  for (const row of seeded) {
    for (const role of roles) {
      grantRole(db, { subject, appSlug: row.slug, role, grantedBy: SUPERUSER_ACTOR });
    }
  }
  const granted = listGrantsForSubject(db, subject).length;
  if (granted !== seeded.length * roles.length) {
    throw new Error(`the fixture holds ${granted} grants, not every role in every app`);
  }

  const { mintAccessToken } = await import("../../tokens/service.js");
  ({ token: accessToken } = await mintAccessToken(subject, newFamilyId()));

  app = await testFastify({ logger: false });
  await app.register(adminAppsRoutes, { db });
  await app.register(adminGrantsRoutes, { db });
  await app.register(adminAccountsRoutes, { db });
  await app.register(adminSessionsRoutes, { db });
  await app.register(adminAuditRoutes, { db });
  await app.ready();

  db.exec("DELETE FROM audit_log");
});

afterAll(async () => {
  await app?.close();
  db?.close();
  await rm(dir, { recursive: true, force: true });
});

const routes = [
  { method: "GET" as const, url: "/console/apps" },
  { method: "POST" as const, url: "/console/apps", payload: { slug: "orchard", name: "Orchard" } },
  { method: "GET" as const, url: "/console/apps/prm" },
  {
    method: "PATCH" as const,
    url: "/console/apps/prm",
    payload: { publicRegistration: true, baselineRole: "user" },
  },
  { method: "DELETE" as const, url: "/console/apps/prm" },
  { method: "GET" as const, url: "/console/grants?app=prm" },
  {
    method: "POST" as const,
    url: "/console/grants",
    payload: { subject: "any", appSlug: "prm", role: "admin" },
  },
  {
    method: "DELETE" as const,
    url: "/console/grants",
    payload: { subject: "any", appSlug: "prm", role: "admin" },
  },
  { method: "GET" as const, url: "/console/accounts" },
  {
    method: "POST" as const,
    url: "/console/accounts",
    payload: { username: "intruder", password: "a-long-enough-password" },
  },
  { method: "POST" as const, url: "/console/accounts/any/disable" },
  { method: "POST" as const, url: "/console/accounts/any/enable" },
  {
    method: "POST" as const,
    url: "/console/accounts/any/password",
    payload: { password: "a-long-enough-password" },
  },
  { method: "GET" as const, url: "/console/accounts/any" },
  { method: "POST" as const, url: "/console/accounts/any/username", payload: { username: "intruder" } },
  { method: "DELETE" as const, url: "/console/accounts/any" },
  { method: "GET" as const, url: "/console/accounts/any/sessions" },
  { method: "DELETE" as const, url: "/console/accounts/any/sessions/any-family" },
  { method: "POST" as const, url: "/console/accounts/any/sessions/revoke" },
  {
    method: "PUT" as const,
    url: "/console/apps/prm/oidc",
    payload: { redirectUris: ["https://app.example/cb"], postLogoutRedirectUris: [], jwks: null },
  },
  { method: "GET" as const, url: "/console/audit" },
];

it("refuses an ordinary account's real access token, however it is presented", async () => {
  for (const route of routes) {
    const presentations = [
      { cookie: `ward_session=${accessToken}` },
      { authorization: `Bearer ${accessToken}` },
      { cookie: `ward_console=${accessToken}` },
      { cookie: `ward_session=${accessToken}; ward_console=${accessToken}` },
    ];

    for (const headers of presentations) {
      const response = await app.inject({ ...route, headers });

      expect(response.statusCode, `${route.method} ${route.url}`).toBe(401);
      expect(response.json()).toEqual({ error: "unauthorized" });
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.headers["www-authenticate"]).toBeUndefined();
    }
  }

  expect(listApps(db).map((row) => row.slug)).toEqual(["atrium", "imbatranimos", "newspapper", "prm", "sports-app"]);
  expect(listGrantsForSubject(db, subject)).toHaveLength(listApps(db).length * 3);
  expect(findUserByUsername(db, "intruder")).toBeUndefined();
  expect(listAudit(db)).toHaveLength(0);
});

it("answers the same 401 for a request with no credential at all", async () => {
  for (const route of routes) {
    const response = await app.inject(route);
    expect(response.statusCode, `${route.method} ${route.url}`).toBe(401);
    expect(response.json()).toEqual({ error: "unauthorized" });
  }
});

it("sends the guard's 401 byte for byte on every admin route", async () => {
  for (const route of routes) {
    const response = await app.inject(route);
    expect(response.statusCode, `${route.method} ${route.url}`).toBe(401);
    expect(response.body, `${route.method} ${route.url}`).toBe('{"error":"unauthorized"}');
  }
});

it("answers a signed-out caller's malformed request with the 401, not a 400", async () => {
  const malformed = [
    { method: "GET" as const, url: "/console/accounts?limit=0" },
    { method: "GET" as const, url: `/console/accounts/${"s".repeat(65)}` },
    { method: "POST" as const, url: "/console/accounts", payload: { username: 1 } },
    { method: "POST" as const, url: "/console/apps", payload: { slug: "NOT A SLUG", name: "x" } },
    { method: "PATCH" as const, url: "/console/apps/prm", payload: {} },
    { method: "GET" as const, url: "/console/grants" },
    { method: "DELETE" as const, url: "/console/grants" },
    { method: "GET" as const, url: "/console/audit?actorKind=robot" },
  ];
  for (const route of malformed) {
    const response = await app.inject(route);
    expect(response.statusCode, `${route.method} ${route.url}`).toBe(401);
    expect(response.body, `${route.method} ${route.url}`).toBe('{"error":"unauthorized"}');
  }

  const notJson = await app.inject({
    method: "POST",
    url: "/console/accounts",
    payload: "{not json",
    headers: { "content-type": "application/json" },
  });
  expect(notJson.statusCode).toBe(400);
  expect(Object.keys(notJson.json<object>())).toEqual(["statusCode", "error", "message"]);
});
