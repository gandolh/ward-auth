import type Database from "better-sqlite3";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { testFastify } from "../../testing/fastify.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CONSOLE_COOKIE_NAME, openConsoleSession, resetConsoleSessionsForTests } from "../../auth/superuser.js";
import { grantTargetId, recordAudit, SUPERUSER_LABEL } from "../../db/audit-log.js";
import { freshDb, seedApps, seedUser } from "../../db/test-support.js";
import { adminAuditRoutes } from "./audit.js";

let db: Database.Database;
let app: FastifyInstance;
let cookie: string;

beforeEach(async () => {
  db = freshDb();
  seedApps(db);

  app = await testFastify({ logger: false });
  await app.register(adminAuditRoutes, { db });
  await app.ready();

  cookie = `${CONSOLE_COOKIE_NAME}=${encodeURIComponent(openConsoleSession().token)}`;
});

afterEach(async () => {
  await app.close();
  db.close();
  resetConsoleSessionsForTests();
});

const asConsole = (init: InjectOptions): Promise<LightMyRequestResponse> =>
  app.inject({ ...init, headers: { ...init.headers, cookie } });

function consoleRow(action: string, targetId = "atrium"): void {
  recordAudit(db, {
    actorKind: "superuser",
    actorLabel: SUPERUSER_LABEL,
    action,
    targetKind: "app",
    targetId,
    detail: { session: "abcd" },
  });
}

function accountRow(subject: string, username: string, action: string): void {
  recordAudit(db, {
    actorKind: "account",
    actorSubject: subject,
    actorLabel: username,
    action,
    targetKind: "user",
    targetId: subject,
  });
}

it("answers 401 with no console session", async () => {
  consoleRow("app.create");

  const response = await app.inject({ method: "GET", url: "/console/audit" });
  expect(response.statusCode).toBe(401);
  expect(response.json()).toEqual({ error: "unauthorized" });
});

it("camel-cases the row and parses the detail", async () => {
  const user = seedUser(db, "cristian");
  accountRow(user.subject, user.username, "session.login");

  const response = await asConsole({ method: "GET", url: "/console/audit" });
  expect(response.statusCode).toBe(200);
  expect(response.headers["cache-control"]).toBe("no-store");

  const [entry] = response.json().entries as Record<string, unknown>[];
  expect(entry).toMatchObject({
    actorKind: "account",
    actorSubject: user.subject,
    actorLabel: "cristian",
    action: "session.login",
    targetKind: "user",
    targetId: user.subject,
    detail: null,
  });
  expect(Object.keys(entry!)).not.toContain("actor_kind");
  expect(typeof entry!["id"]).toBe("number");
  expect(typeof entry!["at"]).toBe("string");
});

it("parses detail into a value rather than handing back its JSON string", async () => {
  consoleRow("app.registration");

  const response = await asConsole({ method: "GET", url: "/console/audit" });
  expect(response.json().entries[0].detail).toEqual({ session: "abcd" });
});

it("falls back to the raw string for a detail that is not JSON", async () => {
  db.prepare(
    `INSERT INTO audit_log (actor_kind, actor_label, action, detail) VALUES ('system', 'job', 'sweep.expired', 'not json')`,
  ).run();

  const response = await asConsole({ method: "GET", url: "/console/audit" });
  expect(response.statusCode).toBe(200);
  expect(response.json().entries[0].detail).toBe("not json");
});

describe("filtering by actor", () => {
  beforeEach(() => {
    const user = seedUser(db, "cristian");
    accountRow(user.subject, user.username, "session.login");
    consoleRow("app.create");
    consoleRow("app.registration");
    recordAudit(db, {
      actorKind: "system",
      actorLabel: "reuse-sweep",
      action: "session.reuse_detected",
      targetKind: "session",
      targetId: "deadbeef",
    });
  });

  it("finds the console's own rows by actorKind, which actorSubject cannot", async () => {
    const byKind = await asConsole({ method: "GET", url: "/console/audit?actorKind=superuser" });
    expect(byKind.statusCode).toBe(200);
    const actions = (byKind.json().entries as { action: string }[]).map((row) => row.action);
    expect(actions.sort()).toEqual(["app.create", "app.registration"]);

    const bySubject = await asConsole({
      method: "GET",
      url: "/console/audit?actorSubject=superuser",
    });
    expect(bySubject.json().entries).toEqual([]);
  });

  it("filters by actorLabel exactly", async () => {
    const response = await asConsole({ method: "GET", url: "/console/audit?actorLabel=superuser" });
    expect(response.json().entries).toHaveLength(2);

    const partial = await asConsole({ method: "GET", url: "/console/audit?actorLabel=super" });
    expect(partial.json().entries).toEqual([]);
  });

  it("filters by actorKind=system and actorKind=account separately", async () => {
    const system = await asConsole({ method: "GET", url: "/console/audit?actorKind=system" });
    expect(system.json().entries).toHaveLength(1);

    const account = await asConsole({ method: "GET", url: "/console/audit?actorKind=account" });
    expect(account.json().entries).toHaveLength(1);
    expect(account.json().entries[0].actorLabel).toBe("cristian");
  });

  it("combines actor and action filters", async () => {
    const response = await asConsole({
      method: "GET",
      url: "/console/audit?actorKind=superuser&action=app.create",
    });
    expect(response.json().entries).toHaveLength(1);
    expect(response.json().entries[0].action).toBe("app.create");
  });

  it("refuses an actorKind that is not one", async () => {
    const response = await asConsole({ method: "GET", url: "/console/audit?actorKind=superusers" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "invalid_request" });
  });
});

it("filters by a grant target id whose role contains a colon", async () => {
  const user = seedUser(db, "cristian");
  const target = grantTargetId(user.subject, "atrium", "a:b");
  recordAudit(db, {
    actorKind: "superuser",
    actorLabel: SUPERUSER_LABEL,
    action: "grant.create",
    targetKind: "grant",
    targetId: target,
  });
  consoleRow("app.create");

  const response = await asConsole({
    method: "GET",
    url: `/console/audit?targetKind=grant&targetId=${encodeURIComponent(target)}`,
  });
  expect(response.json().entries).toHaveLength(1);
  expect(response.json().entries[0].targetId).toBe(target);
});

describe("paging and the total", () => {
  beforeEach(() => {
    for (let index = 0; index < 7; index += 1) {
      consoleRow("app.create", `app-${String(index)}`);
    }
  });

  it("returns newest first and reports the whole log's size", async () => {
    const response = await asConsole({ method: "GET", url: "/console/audit?limit=3" });
    const entries = response.json().entries as { id: number }[];

    expect(entries).toHaveLength(3);
    expect(entries.map((row) => row.id)).toEqual([7, 6, 5]);
    expect(response.json().total).toBe(7);
    expect(response.json().nextBeforeId).toBe(5);
  });

  it("pages with the keyset cursor, and a row landing mid-read shifts nothing", async () => {
    const first = await asConsole({ method: "GET", url: "/console/audit?limit=3" });
    const cursor = first.json().nextBeforeId as number;

    consoleRow("app.delete", "app-new");

    const second = await asConsole({
      method: "GET",
      url: `/console/audit?limit=3&beforeId=${String(cursor)}`,
    });
    expect((second.json().entries as { id: number }[]).map((row) => row.id)).toEqual([4, 3, 2]);
    expect(second.json().total).toBe(8);
  });

  it("reports a null cursor on the last page", async () => {
    const response = await asConsole({ method: "GET", url: "/console/audit?limit=50" });
    expect(response.json().entries).toHaveLength(7);
    expect(response.json().nextBeforeId).toBeNull();
  });

  it("refuses a limit past the cap", async () => {
    const response = await asConsole({ method: "GET", url: "/console/audit?limit=5000" });
    expect(response.statusCode).toBe(400);
  });
});

it("writes nothing", async () => {
  consoleRow("app.create");
  const before = db.prepare<[], number>(`SELECT count(*) FROM audit_log`).pluck().get();

  await asConsole({ method: "GET", url: "/console/audit" });
  await asConsole({ method: "GET", url: "/console/audit?actorKind=superuser" });

  expect(db.prepare<[], number>(`SELECT count(*) FROM audit_log`).pluck().get()).toBe(before);
});

it("answers an empty log with an empty page rather than a 404", async () => {
  const response = await asConsole({ method: "GET", url: "/console/audit" });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ entries: [], total: 0, nextBeforeId: null });
});

it("answers a malformed query with exactly the old 400 body", async () => {
  for (const init of [
    { method: "GET", url: "/console/audit?limit=0" },
    { method: "GET", url: "/console/audit?beforeId=abc" },
    { method: "GET", url: "/console/audit?targetKind=robot" },
  ] satisfies InjectOptions[]) {
    const response = await asConsole(init);
    expect(response.statusCode, `${init.method} ${init.url}`).toBe(400);
    expect(response.body, `${init.method} ${init.url}`).toBe('{"error":"invalid_request"}');
  }
});
