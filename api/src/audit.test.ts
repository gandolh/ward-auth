import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { testFastify } from "./testing/fastify.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  consoleActor,
  recordActorAudit,
  recordConsoleAudit,
  recordRepeatedAudit,
  REPEAT_WINDOW_SECONDS,
  resetRepeatedAuditForTests,
  type AuditActor,
} from "./audit.js";
import { requireConsoleSession } from "./auth/console-guard.js";
import { CONSOLE_COOKIE_NAME, openConsoleSession, resetConsoleSessionsForTests } from "./auth/superuser.js";
import { listAudit } from "./db/audit-log.js";
import { freshDb, seedUser } from "./db/test-support.js";

let db: Database.Database;
let app: FastifyInstance;
let cookie: string;
let sessionId: string;

beforeEach(async () => {
  db = freshDb();

  app = await testFastify({ logger: false });
  app.post("/console/probe", { preHandler: requireConsoleSession }, async (request, reply) => {
    const body = request.body as { action: string; detail?: Record<string, unknown> };
    const row = recordConsoleAudit(db, request, {
      action: body.action,
      targetKind: "app",
      targetId: "atrium",
      detail: body.detail,
    });
    return reply.code(200).send({ id: row.id });
  });
  app.post("/console/ungated", async (request, reply) => {
    return reply.code(200).send({ actor: consoleActor(request) });
  });
  await app.ready();

  const opened = openConsoleSession();
  cookie = `${CONSOLE_COOKIE_NAME}=${encodeURIComponent(opened.token)}`;
  sessionId = opened.session.id;
});

afterEach(async () => {
  await app.close();
  db.close();
  resetConsoleSessionsForTests();
});

it("names the superuser with a null subject and the session in detail", async () => {
  const response = await app.inject({
    method: "POST",
    url: "/console/probe",
    payload: { action: "app.create" },
    headers: { cookie },
  });

  expect(response.statusCode).toBe(200);

  const [row] = listAudit(db);
  expect(row).toMatchObject({
    actor_kind: "superuser",
    actor_subject: null,
    actor_label: "superuser",
    action: "app.create",
    target_kind: "app",
    target_id: "atrium",
  });
  expect(JSON.parse(row!.detail!)).toEqual({ session: sessionId });
});

it("merges the actor's detail under the event's, and the event wins", async () => {
  await app.inject({
    method: "POST",
    url: "/console/probe",
    payload: { action: "app.update", detail: { name: "Atrium", session: "spoofed" } },
    headers: { cookie },
  });

  const [row] = listAudit(db);
  expect(JSON.parse(row!.detail!)).toEqual({ session: "spoofed", name: "Atrium" });
});

it("stores null rather than {} when there is no context at all", () => {
  const actor: AuditActor = { actorKind: "system", actorLabel: "sweep" };
  const row = recordActorAudit(db, actor, { action: "session.revoke" });

  expect(row.detail).toBeNull();
});

it("keeps an account actor's subject, which the schema requires", () => {
  const user = seedUser(db, "cristian");
  const row = recordActorAudit(
    db,
    { actorKind: "account", actorSubject: user.subject, actorLabel: user.username },
    { action: "grant.create", targetKind: "user", targetId: user.subject },
  );

  expect(row.actor_kind).toBe("account");
  expect(row.actor_subject).toBe(user.subject);
});

it("still records an event when no session is attached, losing only the id", async () => {
  const response = await app.inject({ method: "POST", url: "/console/ungated" });

  expect(response.json().actor).toEqual({
    actorKind: "superuser",
    actorLabel: "superuser",
    detail: {},
  });
});

describe("refusals with no credential: a row per window", () => {
  const refusal = (ip: string) => ({
    actorKind: "system" as const,
    actorLabel: "console-login",
    action: "console.login.failed",
    detail: { ip, reason: "malformed" },
  });

  afterEach(() => {
    vi.useRealTimers();
    resetRepeatedAuditForTests();
  });

  it("writes the first of a kind, counts the rest of its window, and carries the count into the next row", () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    expect(recordRepeatedAudit(db, "console.login.malformed", refusal("203.0.113.1"))).toBeDefined();
    for (let i = 0; i < 9; i += 1) {
      expect(recordRepeatedAudit(db, "console.login.malformed", refusal("203.0.113.2"))).toBeUndefined();
    }
    expect(listAudit(db)).toHaveLength(1);

    vi.setSystemTime(Date.now() + REPEAT_WINDOW_SECONDS * 1000);
    const next = recordRepeatedAudit(db, "console.login.malformed", refusal("203.0.113.3"));
    expect(JSON.parse(next!.detail!)).toEqual({ ip: "203.0.113.3", reason: "malformed", unrecorded: 9 });

    vi.setSystemTime(Date.now() + REPEAT_WINDOW_SECONDS * 1000);
    const quiet = recordRepeatedAudit(db, "console.login.malformed", refusal("203.0.113.4"));
    expect(JSON.parse(quiet!.detail!)).toEqual({ ip: "203.0.113.4", reason: "malformed" });
    expect(listAudit(db)).toHaveLength(3);
  });

  it("keeps a window per kind, so one kind's noise does not hide another's first row", () => {
    recordRepeatedAudit(db, "console.login.malformed", refusal("203.0.113.1"));
    recordRepeatedAudit(db, "console.login.malformed", refusal("203.0.113.1"));
    expect(recordRepeatedAudit(db, "console.login.locked-out", refusal("203.0.113.1"))).toBeDefined();
    expect(recordRepeatedAudit(db, "oidc.cancelled", refusal("203.0.113.1"))).toBeDefined();
    expect(listAudit(db)).toHaveLength(3);
  });
});
