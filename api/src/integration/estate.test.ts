import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ORIGIN = "https://ward.test";
const ADMIN_USERNAME = "break-glass";
const ADMIN_PASSWORD = "a-long-random-break-glass-password";
const PASSWORD = "correct-horse-battery-staple";

let dir: string;
let app: FastifyInstance;

let mod: {
  cookie: typeof import("../auth/cookie.js");
  superuser: typeof import("../auth/superuser.js");
  connection: {
    getDb: typeof import("../db/connection.js").getDb;
    closeDb: typeof import("../db/connection.js").closeDb;
  };
  auditLog: typeof import("../db/audit-log.js");
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-integration-"));

  process.env["PORT"] = "8798";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "ward.db");
  process.env["WARD_ADMIN_USERNAME"] = ADMIN_USERNAME;
  process.env["WARD_ADMIN_PASSWORD"] = ADMIN_PASSWORD;
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = ORIGIN;
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = "api/mail-outbox";
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";

  const config = await import("../config.js");

  const { generateSigningKeyFile } = await import("../tokens/keygen.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  const { getDb, closeDb } = await import("../db/connection.js");
  const { runMigrations } = await import("../db/migrate.js");
  const db = await getDb();
  runMigrations(db);

  mod = {
    cookie: await import("../auth/cookie.js"),
    superuser: await import("../auth/superuser.js"),
    connection: { getDb, closeDb },
    auditLog: await import("../db/audit-log.js"),
  };

  const { buildApp } = await import("../app.js");
  app = await buildApp();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  mod?.connection.closeDb();
  await rm(dir, { recursive: true, force: true });
});

function setCookieHeaders(response: LightMyRequestResponse): string[] {
  const raw = response.headers["set-cookie"];
  return raw === undefined ? [] : Array.isArray(raw) ? raw : [String(raw)];
}

function cookieValue(response: LightMyRequestResponse, name: string): string | undefined {
  for (const header of setCookieHeaders(response)) {
    const eq = header.indexOf("=");
    if (eq === -1) continue;
    if (header.slice(0, eq).trim() !== name) continue;
    const rest = header.slice(eq + 1);
    const end = rest.indexOf(";");
    return end === -1 ? rest : rest.slice(0, end);
  }
  return undefined;
}

function cookieHeader(pairs: Record<string, string>): string {
  return Object.entries(pairs)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

async function loginAs(
  username: string,
  password: string,
  device: string,
): Promise<{ accessToken: string; refreshToken: string; body: Record<string, unknown> }> {
  const response = await app.inject({
    method: "POST",
    url: "/login",
    headers: { "x-forwarded-for": device },
    payload: { username, password },
  });
  expect(response.statusCode, `POST /login as ${username} (${device})`).toBe(200);

  const accessToken = cookieValue(response, mod.cookie.ACCESS_COOKIE_NAME);
  const refreshToken = cookieValue(response, mod.cookie.REFRESH_COOKIE_NAME);
  expect(accessToken, `POST /login as ${username} set an access cookie`).toBeDefined();
  expect(refreshToken, `POST /login as ${username} set a refresh cookie`).toBeDefined();

  return {
    accessToken: accessToken!,
    refreshToken: refreshToken!,
    body: response.json<Record<string, unknown>>(),
  };
}

async function sessionFor(accessToken: string): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url: "/session",
    headers: { cookie: cookieHeader({ [mod.cookie.ACCESS_COOKIE_NAME]: accessToken }) },
  });
}

async function refreshWith(refreshToken: string): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: "/refresh",
    headers: { cookie: cookieHeader({ [mod.cookie.REFRESH_COOKIE_NAME]: refreshToken }) },
    payload: {},
  });
}

async function logoutWith(refreshToken: string): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: "/logout",
    headers: { cookie: cookieHeader({ [mod.cookie.REFRESH_COOKIE_NAME]: refreshToken }) },
  });
}

async function consoleLogin(): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/console/login",
    headers: { "x-forwarded-for": "203.0.113.1" },
    payload: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
  });
  expect(response.statusCode, "POST /console/login with the break-glass credential").toBe(200);

  const cookie = cookieValue(response, mod.superuser.CONSOLE_COOKIE_NAME);
  expect(cookie, "POST /console/login set a console cookie").toBeDefined();
  return cookie!;
}

function withConsole(consoleCookie: string): { cookie: string } {
  return { cookie: cookieHeader({ [mod.superuser.CONSOLE_COOKIE_NAME]: consoleCookie }) };
}

async function createApp(consoleCookie: string, slug: string, name: string): Promise<{ slug: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/console/apps",
    headers: withConsole(consoleCookie),
    payload: { slug, name },
  });
  expect(response.statusCode, `POST /console/apps to register "${slug}"`).toBe(201);
  return response.json<{ app: { slug: string } }>().app;
}

async function createAccount(consoleCookie: string, username: string, password: string): Promise<{ subject: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/console/accounts",
    headers: withConsole(consoleCookie),
    payload: { username, password },
  });
  expect(response.statusCode, `POST /console/accounts to create "${username}"`).toBe(201);
  return response.json<{ account: { subject: string } }>().account;
}

async function grantRoleViaConsole(
  consoleCookie: string,
  subject: string,
  appSlug: string,
  role: string,
): Promise<void> {
  const response = await app.inject({
    method: "POST",
    url: "/console/grants",
    headers: withConsole(consoleCookie),
    payload: { subject, appSlug, role },
  });
  expect(response.statusCode, `POST /console/grants — grant "${role}" on "${appSlug}" to ${subject}`).toBe(200);
}

async function revokeRoleViaConsole(
  consoleCookie: string,
  subject: string,
  appSlug: string,
  role: string,
): Promise<void> {
  const response = await app.inject({
    method: "DELETE",
    url: "/console/grants",
    headers: withConsole(consoleCookie),
    payload: { subject, appSlug, role },
  });
  expect(response.statusCode, `DELETE /console/grants — revoke "${role}" on "${appSlug}" from ${subject}`).toBe(200);
}

async function disableAccountViaConsole(consoleCookie: string, subject: string): Promise<void> {
  const response = await app.inject({
    method: "POST",
    url: `/console/accounts/${subject}/disable`,
    headers: withConsole(consoleCookie),
    payload: {},
  });
  expect(response.statusCode, `POST /console/accounts/${subject}/disable`).toBe(200);
}

describe("flow 1 — the console bootstraps the estate", () => {
  let consoleCookie: string;
  let subject: string;
  let accessToken: string;

  it("logs into the console, registers an app, creates an account and grants two roles", async () => {
    consoleCookie = await consoleLogin();

    const registered = await createApp(consoleCookie, "atrium", "Atrium");
    expect(registered.slug, "the app just registered is named atrium").toBe("atrium");

    const account = await createAccount(consoleCookie, "alice", PASSWORD);
    subject = account.subject;

    await grantRoleViaConsole(consoleCookie, subject, "atrium", "editor");
    await grantRoleViaConsole(consoleCookie, subject, "atrium", "viewer");

    const session = await loginAs("alice", PASSWORD, "203.0.113.10");
    accessToken = session.accessToken;

    const introspected = await sessionFor(accessToken);
    expect(introspected.statusCode, "GET /session for alice's fresh login").toBe(200);
    expect(
      introspected.json(),
      "the estate's bring-up sequence: register → create → grant twice → login → session check",
    ).toEqual({
      active: true,
      subject,
      username: "alice",
      grants: { atrium: ["editor", "viewer"] },
    });
  });

  it("shows a grant added through the console on the very next introspection — no re-login", async () => {
    await grantRoleViaConsole(consoleCookie, subject, "atrium", "admin");

    const introspected = await sessionFor(accessToken);
    expect(introspected.json(), "the same access token, unchanged, after POST /console/grants added admin").toEqual({
      active: true,
      subject,
      username: "alice",
      grants: { atrium: ["admin", "editor", "viewer"] },
    });
  });

  it("shows a grant revoked through the console disappearing on the very next introspection", async () => {
    await revokeRoleViaConsole(consoleCookie, subject, "atrium", "viewer");

    const introspected = await sessionFor(accessToken);
    expect(
      introspected.json(),
      "the same access token, unchanged, after DELETE /console/grants removed viewer",
    ).toEqual({
      active: true,
      subject,
      username: "alice",
      grants: { atrium: ["admin", "editor"] },
    });
  });
});

describe("flow 4 — disabling an account ends its live session end to end", () => {
  it("logs in, confirms active, disables the account, and both /session and /refresh refuse the same still-valid credentials", async () => {
    const consoleCookie = await consoleLogin();
    const { subject } = await createAccount(consoleCookie, "diana", PASSWORD);

    const session = await loginAs("diana", PASSWORD, "203.0.113.20");

    const before = await sessionFor(session.accessToken);
    expect(before.json(), "diana's freshly-minted token introspects live").toMatchObject({
      active: true,
    });

    await disableAccountViaConsole(consoleCookie, subject);

    const after = await sessionFor(session.accessToken);
    expect(
      after.json(),
      "the SAME still-cryptographically-valid access token, after POST /console/accounts/:subject/disable",
    ).toEqual({ active: false });

    const refreshed = await refreshWith(session.refreshToken);
    expect(refreshed.statusCode, "POST /refresh with a disabled account's still-unexpired refresh token").toBe(401);
    expect(refreshed.json()).toEqual({ error: "invalid_refresh" });
  });
});

describe("flow 5 — refresh rotation, and reuse killing the family, over real HTTP", () => {
  it("rotates twice, then a replay of the ORIGINAL refresh token kills the whole family", async () => {
    const consoleCookie = await consoleLogin();
    await createAccount(consoleCookie, "erin", PASSWORD);

    const login = await loginAs("erin", PASSWORD, "203.0.113.30");
    expect(
      (await sessionFor(login.accessToken)).json(),
      "erin's freshly-minted access token introspects live",
    ).toMatchObject({ active: true });

    const first = await refreshWith(login.refreshToken);
    expect(first.statusCode, "POST /refresh with R1 (first rotation)").toBe(200);
    const secondAccessToken = cookieValue(first, mod.cookie.ACCESS_COOKIE_NAME)!;
    const secondRefreshToken = cookieValue(first, mod.cookie.REFRESH_COOKIE_NAME)!;
    expect(
      (await sessionFor(secondAccessToken)).json(),
      "the access token minted on rotation #1 introspects live",
    ).toMatchObject({ active: true });

    const second = await refreshWith(secondRefreshToken);
    expect(second.statusCode, "POST /refresh with R2 (second rotation)").toBe(200);
    const thirdAccessToken = cookieValue(second, mod.cookie.ACCESS_COOKIE_NAME)!;
    expect(
      (await sessionFor(thirdAccessToken)).json(),
      "the access token minted on rotation #2 introspects live",
    ).toMatchObject({ active: true });

    const replay = await refreshWith(login.refreshToken);
    expect(replay.statusCode, "POST /refresh replaying the original R1").toBe(401);
    expect(replay.json()).toEqual({ error: "invalid_refresh" });

    const afterReplay = await sessionFor(thirdAccessToken);
    expect(afterReplay.json(), "the current, legitimately-rotated access token, after R1 was replayed").toEqual({
      active: false,
    });
  });
});

describe("flow 6 — per-device revocation: the reason the sid claim exists", () => {
  it("signing out one device leaves that device's token dead and the OTHER device's token live", async () => {
    const consoleCookie = await consoleLogin();
    await createAccount(consoleCookie, "frank", PASSWORD);

    const laptop = await loginAs("frank", PASSWORD, "203.0.113.40");
    const phone = await loginAs("frank", PASSWORD, "203.0.113.41");

    const laptopBefore = await sessionFor(laptop.accessToken);
    const phoneBefore = await sessionFor(phone.accessToken);
    expect(laptopBefore.json(), "the laptop's token, before any logout").toMatchObject({
      active: true,
    });
    expect(phoneBefore.json(), "the phone's token, before any logout").toMatchObject({
      active: true,
    });

    const loggedOut = await logoutWith(laptop.refreshToken);
    expect(loggedOut.statusCode, "POST /logout with the laptop's refresh cookie").toBe(204);

    const laptopAfter = await sessionFor(laptop.accessToken);
    const phoneAfter = await sessionFor(phone.accessToken);

    expect(
      laptopAfter.json(),
      "the LOGGED-OUT device's access token — before sid, this was `active: true` for its remaining 15 minutes",
    ).toEqual({ active: false });
    expect(phoneAfter.json(), "the OTHER device's access token — untouched by the laptop's logout").toMatchObject({
      active: true,
    });
  });
});

describe("flow 7 — the superuser console session cannot open an app, and an app account cannot open the console", () => {
  it("a real console session presented to /session is active: false, in either cookie", async () => {
    const consoleCookie = await consoleLogin();

    const byConsoleCookie = await app.inject({
      method: "GET",
      url: "/session",
      headers: { cookie: cookieHeader({ [mod.superuser.CONSOLE_COOKIE_NAME]: consoleCookie }) },
    });
    const bySessionCookie = await sessionFor(consoleCookie);

    expect(byConsoleCookie.json(), "a real console token in the console cookie, to /session").toEqual({
      active: false,
    });
    expect(bySessionCookie.json(), "the same console token in the ward_session cookie").toEqual({
      active: false,
    });
  });

  it("an ordinary account's access token cannot open an admin route, however many grants it holds", async () => {
    const consoleCookie = await consoleLogin();

    await createApp(consoleCookie, "prm", "PRM");
    await createApp(consoleCookie, "newspapper", "Newspapper");
    const { subject } = await createAccount(consoleCookie, "grace", PASSWORD);
    for (const [appSlug, role] of [
      ["atrium", "owner"],
      ["prm", "owner"],
      ["newspapper", "owner"],
    ] as const) {
      await grantRoleViaConsole(consoleCookie, subject, appSlug, role);
    }

    const session = await loginAs("grace", PASSWORD, "203.0.113.50");

    expect(
      (await sessionFor(session.accessToken)).json(),
      "grace's token genuinely carries owner in three apps",
    ).toMatchObject({
      active: true,
      grants: { atrium: ["owner"], prm: ["owner"], newspapper: ["owner"] },
    });

    const asConsoleCookie = await app.inject({
      method: "GET",
      url: "/console/accounts",
      headers: {
        cookie: cookieHeader({ [mod.superuser.CONSOLE_COOKIE_NAME]: session.accessToken }),
      },
    });
    const asSessionCookie = await app.inject({
      method: "GET",
      url: "/console/accounts",
      headers: { cookie: cookieHeader({ [mod.cookie.ACCESS_COOKIE_NAME]: session.accessToken }) },
    });
    const asBearer = await app.inject({
      method: "GET",
      url: "/console/accounts",
      headers: { authorization: `Bearer ${session.accessToken}` },
    });

    expect(asConsoleCookie.statusCode, "grace's access token in the ward_console cookie, on an admin route").toBe(401);
    expect(
      asSessionCookie.statusCode,
      "grace's access token in its OWN cookie, on an admin route the guard never reads it from",
    ).toBe(401);
    expect(asBearer.statusCode, "grace's access token as a bearer header, on an admin route").toBe(401);
  });
});

describe("flow 8 — the audit trail, read back after everything above", () => {
  it("holds the console actions and session events above with actors named correctly", async () => {
    const db = await mod.connection.getDb();
    const rows = mod.auditLog.listAudit(db, { limit: 1000 });

    const actionsSeen = new Set(rows.map((row) => row.action));
    for (const expected of [
      "console.login",
      "app.create",
      "user.create",
      "grant.create",
      "grant.revoke",
      "session.login",
      "user.disable",
      "session.reuse_detected",
      "session.logout",
    ]) {
      expect(actionsSeen, `audit_log contains at least one "${expected}" row`).toContain(expected);
    }

    const consoleRows = rows.filter((row) => row.action.startsWith("console.") || row.action === "app.create");
    expect(consoleRows.length, "at least one console-attributed row exists").toBeGreaterThan(0);
    for (const row of consoleRows) {
      expect(row.actor_kind, `row "${row.action}" is attributed to the superuser`).toBe("superuser");
      expect(row.actor_subject, `row "${row.action}" carries no actor subject`).toBeNull();
    }

    const loginRows = rows.filter((row) => row.action === "session.login" && row.actor_label === "alice");
    expect(loginRows.length, 'alice\'s "session.login" row exists').toBeGreaterThan(0);
    expect(loginRows[0]!.actor_kind).toBe("account");
    expect(loginRows[0]!.actor_subject).not.toBeNull();

    const grantRow = rows.find((row) => {
      if (row.action !== "grant.create" || row.target_id === null) return false;
      const target = mod.auditLog.parseGrantTargetId(row.target_id);
      return target?.appSlug === "atrium" && ["admin", "editor", "viewer"].includes(target.role);
    });
    expect(grantRow, "one of alice's grant.create rows for atrium exists in the log").toBeDefined();
    const parsed = mod.auditLog.parseGrantTargetId(grantRow!.target_id!);
    expect(parsed, "the real target_id parses back into its triple").toBeDefined();
    expect(parsed!.appSlug).toBe("atrium");
    expect(["admin", "editor", "viewer"]).toContain(parsed!.role);
    expect(
      mod.auditLog.grantTargetId(parsed!.subject, parsed!.appSlug, parsed!.role),
      "re-encoding the parsed triple reproduces the exact stored target_id",
    ).toBe(grantRow!.target_id);
  });
});
