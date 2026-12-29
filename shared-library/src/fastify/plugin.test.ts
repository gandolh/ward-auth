import Database from "better-sqlite3";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SESSION_IDLE_SECONDS,
  SESSION_RENEW_INTERVAL_SECONDS,
  createAccounts,
  seedUsers,
  type Accounts,
} from "../core/accounts.js";
import { LOCKOUT_MAX_FAILURES } from "../core/lockout.js";
import { createSqliteStore, type SqliteHandle } from "../store/sqlite.js";
import { requireRole, wardAuth, type WardAuthOptions } from "./plugin.js";

const ORIGIN = "http://localhost:5173";
const COOKIE = "demo_session";
const COOKIE_PATH = "/demo/api";

let app: FastifyInstance | undefined;
let clock = Date.UTC(2026, 9, 13, 12, 0, 0);

afterEach(async () => {
  await app?.close();
  app = undefined;
});

interface Harness {
  app: FastifyInstance;
  accounts: Accounts;
  db: SqliteHandle;
}

async function build(
  overrides: Partial<WardAuthOptions> = {},
  db: SqliteHandle = new Database(":memory:"),
): Promise<Harness> {
  const accounts = createAccounts({ store: createSqliteStore(db), now: () => clock });
  await seedUsers(accounts, [
    { username: "alice", password: "correct horse", role: "admin" },
    { username: "bob", password: "bob's password", role: "member" },
  ]);

  const instance = Fastify();
  await instance.register(wardAuth, {
    accounts,
    cookieName: COOKIE,
    cookiePath: COOKIE_PATH,
    publicOrigin: ORIGIN,
    publicRoutes: ["GET /health"],
    now: () => clock,
    ...overrides,
  });

  instance.get("/health", async () => ({ ok: true }));
  instance.get("/me", async (request) => ({ user: request.auth?.user ?? null }));
  instance.delete("/things/:id", { preHandler: requireRole("admin") }, async () => ({
    deleted: true,
  }));
  await instance.register(async (child) => {
    child.get("/nested", async (request) => ({ id: request.auth?.user.id }));
  });

  await instance.ready();
  app = instance;
  return { app: instance, accounts, db };
}

function cookieFrom(response: LightMyRequestResponse): string | undefined {
  const header = response.headers["set-cookie"];
  const all = Array.isArray(header) ? header : header === undefined ? [] : [header];
  const ours = all.find((value) => value.startsWith(`${COOKIE}=`));
  return ours?.split(";")[0];
}

function setCookieHeader(response: LightMyRequestResponse): string {
  const header = response.headers["set-cookie"];
  return Array.isArray(header) ? header.join("\n") : (header ?? "");
}

async function login(h: Harness, username: string, password: string, headers: Record<string, string> = {}) {
  return h.app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { username, password },
    headers,
  });
}

describe("end to end", () => {
  it("seed, login, guarded route, password change ends other sessions, logout that leaves the cookie", async () => {
    const h = await build();

    expect((await h.app.inject({ method: "GET", url: "/me" })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "GET", url: "/auth/session" })).json()).toEqual({
      user: null,
      session: null,
      ward: { enabled: false, linked: false },
    });

    const here = await login(h, "alice", "correct horse");
    expect(here.statusCode).toBe(200);
    expect(here.json()).toMatchObject({
      user: { username: "alice", role: "admin", hasPassword: true },
    });
    const hereCookie = cookieFrom(here)!;
    const elsewhereCookie = cookieFrom(await login(h, "alice", "correct horse"))!;
    expect(hereCookie).not.toBe(elsewhereCookie);

    const me = await h.app.inject({ method: "GET", url: "/me", headers: { cookie: hereCookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ user: { username: "alice" } });
    const nested = await h.app.inject({
      method: "GET",
      url: "/nested",
      headers: { cookie: elsewhereCookie },
    });
    expect(nested.statusCode).toBe(200);

    const change = await h.app.inject({
      method: "POST",
      url: "/auth/password",
      headers: { cookie: hereCookie },
      payload: { currentPassword: "correct horse", newPassword: "battery staple" },
    });
    expect(change.statusCode).toBe(204);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: elsewhereCookie } })).statusCode).toBe(
      401,
    );
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: hereCookie } })).statusCode).toBe(200);
    expect((await login(h, "alice", "correct horse")).statusCode).toBe(401);
    expect((await login(h, "alice", "battery staple")).statusCode).toBe(200);

    const out = await h.app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { cookie: hereCookie },
    });
    expect(out.statusCode).toBe(204);
    expect(out.headers["set-cookie"]).toBeUndefined();
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: hereCookie } })).statusCode).toBe(401);
  });

  it("works the same over node:sqlite, as sports-app hands it", async () => {
    const h = await build({}, new DatabaseSync(":memory:"));
    const cookie = cookieFrom(await login(h, "bob", "bob's password"))!;
    const me = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
    expect(me.json()).toMatchObject({ user: { username: "bob", role: "member" } });
  });
});

describe("the cookie", () => {
  it("is HttpOnly, SameSite=Lax, scoped to the API path, and not Secure on loopback HTTP", async () => {
    const h = await build();
    const header = setCookieHeader(await login(h, "alice", "correct horse"));

    expect(header).toMatch(
      new RegExp(`^${COOKIE}=[A-Za-z0-9_-]{43}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=\\d+$`),
    );
  });

  it("is Secure for an HTTPS origin", async () => {
    const h = await build({ publicOrigin: "https://example.com" });
    expect(setCookieHeader(await login(h, "alice", "correct horse"))).toContain("; Secure");
  });

  it("is re-sent with a fresh Max-Age when the sliding expiry moves, and not before", async () => {
    const h = await build();
    const cookie = cookieFrom(await login(h, "alice", "correct horse"))!;

    const early = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
    expect(early.headers["set-cookie"]).toBeUndefined();

    clock += SESSION_RENEW_INTERVAL_SECONDS * 1000;
    const later = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
    expect(cookieFrom(later)).toBe(cookie);
  });

  it("is left as it is when it names no session, and opens nothing", async () => {
    const h = await build();
    const expired = cookieFrom(await login(h, "alice", "correct horse"))!;
    clock += SESSION_IDLE_SECONDS * 1000;
    const signedOut = cookieFrom(await login(h, "alice", "correct horse"))!;
    await h.app.inject({ method: "POST", url: "/auth/logout", headers: { cookie: signedOut } });

    for (const cookie of [`${COOKIE}=nonsense`, expired, signedOut]) {
      const guarded = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
      expect(guarded.statusCode).toBe(401);
      expect(guarded.json()).toEqual({ error: "unauthorized" });
      expect(guarded.headers["set-cookie"]).toBeUndefined();

      const session = await h.app.inject({ method: "GET", url: "/auth/session", headers: { cookie } });
      expect(session.json()).toEqual({ user: null, session: null, ward: { enabled: false, linked: false } });
      expect(session.headers["set-cookie"]).toBeUndefined();
    }
  });

  it("is replaced by the next sign-in after a logout left it", async () => {
    const h = await build();
    const left = cookieFrom(await login(h, "alice", "correct horse"))!;
    await h.app.inject({ method: "POST", url: "/auth/logout", headers: { cookie: left } });

    const next = await login(h, "bob", "bob's password", { cookie: left });

    expect(next.statusCode).toBe(200);
    const bob = cookieFrom(next)!;
    expect(bob).not.toBe(left);
    const me = await h.app.inject({ method: "GET", url: "/me", headers: { cookie: bob } });
    expect(me.json()).toMatchObject({ user: { username: "bob" } });
  });

  it("refuses an unusable configuration at boot", async () => {
    await expect(build({ cookieName: "bad name" })).rejects.toThrow(/cookieName/);
    await expect(build({ cookiePath: "api" })).rejects.toThrow(/cookiePath/);
    await expect(build({ publicOrigin: "https://example.com/app" })).rejects.toThrow(/bare origin/);
  });
});

describe("a cookie sent more than once", () => {
  function both(first: string, second: string): string {
    return `${first}; ${second}`;
  }

  it("signs the request out, whichever copy names a live session, and sets no cookie", async () => {
    const h = await build();
    const alice = cookieFrom(await login(h, "alice", "correct horse"))!;
    const bob = cookieFrom(await login(h, "bob", "bob's password"))!;

    for (const cookie of [both(alice, bob), both(bob, alice), both(alice, `${COOKIE}=nonsense`)]) {
      const guarded = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
      expect(guarded.statusCode).toBe(401);
      expect(guarded.json()).toEqual({ error: "unauthorized" });
      expect(guarded.headers["set-cookie"]).toBeUndefined();

      const session = await h.app.inject({ method: "GET", url: "/auth/session", headers: { cookie } });
      expect(session.json()).toMatchObject({ user: null, session: null });
      expect(session.headers["set-cookie"]).toBeUndefined();
    }

    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: alice } })).statusCode).toBe(200);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: bob } })).statusCode).toBe(200);
    expect(
      (await h.app.inject({ method: "GET", url: "/me", headers: { cookie: both(`${COOKIE}=`, alice) } })).statusCode,
    ).toBe(200);
  });

  it("ends the session of every copy on logout, and leaves the cookies", async () => {
    const h = await build();
    const alice = cookieFrom(await login(h, "alice", "correct horse"))!;
    const bob = cookieFrom(await login(h, "bob", "bob's password"))!;

    const out = await h.app.inject({ method: "POST", url: "/auth/logout", headers: { cookie: both(bob, alice) } });
    expect(out.statusCode).toBe(204);
    expect(out.headers["set-cookie"]).toBeUndefined();

    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: alice } })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: bob } })).statusCode).toBe(401);
  });

  it("finds no earlier session to replace at a sign-in", async () => {
    const h = await build();
    const first = cookieFrom(await login(h, "alice", "correct horse"))!;
    const second = cookieFrom(await login(h, "alice", "correct horse"))!;

    const again = await login(h, "alice", "correct horse", { cookie: both(first, second) });
    expect(again.statusCode).toBe(200);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: first } })).statusCode).toBe(200);
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: second } })).statusCode).toBe(200);
  });
});

describe("a password set while a sign-in is under way", () => {
  it("answers the sign-in as a wrong password, and leaves no session", async () => {
    const db = new Database(":memory:");
    const store = createSqliteStore(db);
    const others = createAccounts({ store, now: () => clock });
    const accounts = createAccounts({
      now: () => clock,
      store: {
        ...store,
        createSession: async (session) => {
          await others.setPassword(session.userId, "a reset password");
          store.createSession(session);
        },
      },
    });
    const h = await build({ accounts }, db);

    const late = await login(h, "alice", "correct horse");

    expect(late.statusCode).toBe(401);
    expect(late.json()).toEqual({ error: "invalid_credentials" });
    expect(late.headers["set-cookie"]).toBeUndefined();
    expect(store.deleteUserSessions((await others.findUserByUsername("alice"))!.id)).toBe(0);
  });
});

describe("the guard", () => {
  it("lets allowlisted routes, the plugin's own public routes and preflights through", async () => {
    const h = await build();
    expect((await h.app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect((await h.app.inject({ method: "HEAD", url: "/health" })).statusCode).toBe(200);
    expect((await h.app.inject({ method: "GET", url: "/health?x=1" })).statusCode).toBe(200);
    expect((await h.app.inject({ method: "OPTIONS", url: "/me" })).statusCode).not.toBe(401);
    expect((await h.app.inject({ method: "POST", url: "/auth/logout" })).statusCode).toBe(204);
  });

  it("matches the route pattern, not the URL, and fails closed on an unknown path", async () => {
    const h = await build({ publicRoutes: ["GET /health"] });
    expect((await h.app.inject({ method: "POST", url: "/health" })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "GET", url: "/no/such/route" })).statusCode).toBe(401);
  });

  it("accepts an isPublic predicate for what patterns cannot say", async () => {
    const h = await build({ isPublic: (request) => request.url.startsWith("/nested") });
    expect((await h.app.inject({ method: "GET", url: "/nested" })).statusCode).toBe(200);
  });

  it("gives isPublic the matched route's pattern, however the address was typed", async () => {
    const h = await build({ isPublic: (_request, path) => path !== "/me" });
    expect((await h.app.inject({ method: "GET", url: "/%6de?x=1" })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "GET", url: "/nested" })).statusCode).toBe(200);
  });

  it("gives isPublic the address without its query when no route matched", async () => {
    const h = await build({ isPublic: (_request, path) => path === "/no/such/route" });
    expect((await h.app.inject({ method: "GET", url: "/no/such/route?x=1" })).statusCode).toBe(404);
    expect((await h.app.inject({ method: "GET", url: "/another/route" })).statusCode).toBe(401);
  });

  it("guards the password route: no session, no change", async () => {
    const h = await build();
    const response = await h.app.inject({
      method: "POST",
      url: "/auth/password",
      payload: { currentPassword: "correct horse", newPassword: "battery staple" },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "unauthorized" });
  });

  it("requireRole lets through only the named roles", async () => {
    const h = await build();
    const admin = cookieFrom(await login(h, "alice", "correct horse"))!;
    const member = cookieFrom(await login(h, "bob", "bob's password"))!;

    expect((await h.app.inject({ method: "DELETE", url: "/things/1", headers: { cookie: admin } })).statusCode).toBe(
      200,
    );
    const refused = await h.app.inject({
      method: "DELETE",
      url: "/things/1",
      headers: { cookie: member },
    });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ error: "forbidden" });
  });
});

describe("the validateSession hook", () => {
  it("refuses the request with the validator's reason, on guarded routes and in /session", async () => {
    const h = await build({
      validateSession: (resolved) =>
        resolved.user.username === "bob" ? { ok: false, reason: "ward_unavailable" } : { ok: true },
    });
    const bob = cookieFrom(await login(h, "bob", "bob's password"))!;
    const alice = cookieFrom(await login(h, "alice", "correct horse"))!;

    const refused = await h.app.inject({ method: "GET", url: "/me", headers: { cookie: bob } });
    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toEqual({ error: "unauthorized", reason: "ward_unavailable" });
    expect((await h.app.inject({ method: "GET", url: "/auth/session", headers: { cookie: bob } })).json()).toEqual({
      user: null,
      session: null,
      reason: "ward_unavailable",
      ward: { enabled: false, linked: false },
    });

    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: alice } })).statusCode).toBe(200);
  });

  it("ends the session when the verdict says so, and leaves the cookie", async () => {
    let calls = 0;
    const h = await build({
      validateSession: () => {
        calls += 1;
        return { ok: false, reason: "revoked", endSession: true };
      },
    });
    const cookie = cookieFrom(await login(h, "bob", "bob's password"))!;

    const first = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
    expect(first.json()).toEqual({ error: "unauthorized", reason: "revoked" });
    expect(first.headers["set-cookie"]).toBeUndefined();

    const second = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
    expect(second.json()).toEqual({ error: "unauthorized" });
    expect(calls).toBe(1);
  });

  it("fails closed when a validator throws", async () => {
    const h = await build({
      validateSession: async () => {
        throw new Error("network down");
      },
    });
    const cookie = cookieFrom(await login(h, "bob", "bob's password"))!;
    const response = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "unauthorized", reason: "session_check_failed" });
  });
});

describe("login", () => {
  it("gives one answer for an unknown user and a wrong password", async () => {
    const h = await build();
    const unknown = await login(h, "nobody", "correct horse");
    const wrong = await login(h, "alice", "wrong horse");
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json()).toEqual(wrong.json());
    expect(unknown.json()).toEqual({ error: "invalid_credentials" });
  });

  it("answers a malformed body with 400 and does not count it", async () => {
    const h = await build();
    for (let i = 0; i < LOCKOUT_MAX_FAILURES + 2; i += 1) {
      expect(
        (await h.app.inject({ method: "POST", url: "/auth/login", payload: { username: "alice" } })).statusCode,
      ).toBe(400);
    }
    expect((await login(h, "alice", "correct horse")).statusCode).toBe(200);
  });

  it("locks the forwarded address out on the sixth attempt, and only that address", async () => {
    const h = await build();
    const attacker = { "x-forwarded-for": "1.2.3.4, 203.0.113.9" };
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      expect((await login(h, "alice", "wrong horse", attacker)).statusCode).toBe(401);
    }

    const locked = await login(h, "alice", "correct horse", attacker);
    expect(locked.statusCode).toBe(429);
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
    expect(locked.json()).toMatchObject({ error: "too_many_attempts" });

    expect((await login(h, "alice", "correct horse", { "x-forwarded-for": "9.9.9.9, 203.0.113.9" })).statusCode).toBe(
      429,
    );
    expect((await login(h, "alice", "correct horse", { "x-forwarded-for": "198.51.100.4" })).statusCode).toBe(200);
  });

  it("refuses a cross-site browser request before looking at credentials", async () => {
    const h = await build();
    expect((await login(h, "alice", "correct horse", { origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await login(h, "alice", "correct horse", { "sec-fetch-site": "cross-site" })).statusCode).toBe(403);
    expect(
      (
        await login(h, "alice", "correct horse", {
          origin: ORIGIN,
          "sec-fetch-site": "same-origin",
        })
      ).statusCode,
    ).toBe(200);
  });

  it("counts attempts still in flight: twenty at once from one address get five 401s and fifteen 429s", async () => {
    const h = await build();
    const from = { "x-forwarded-for": "198.51.100.200" };

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) => login(h, "alice", `wrong horse ${i}`, from)),
    );
    const statuses = responses.map((response) => response.statusCode);
    expect(statuses.filter((status) => status === 401)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(15);

    expect((await login(h, "alice", "correct horse", from)).statusCode).toBe(429);
  });

  it("frees the slot of an attempt that succeeded or never parsed", async () => {
    const h = await build();
    const from = { "x-forwarded-for": "198.51.100.201" };

    const settled = await Promise.all([
      ...Array.from({ length: 3 }, () => login(h, "alice", "correct horse", from)),
      ...Array.from({ length: 2 }, () =>
        h.app.inject({ method: "POST", url: "/auth/login", headers: from, payload: { username: "" } }),
      ),
    ]);
    expect(settled.map((response) => response.statusCode).sort()).toEqual([200, 200, 200, 400, 400]);

    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      expect((await login(h, "alice", "wrong horse", from)).statusCode).toBe(401);
    }
    expect((await login(h, "alice", "wrong horse", from)).statusCode).toBe(429);
  });

  it("counts every address in one IPv6 /64 against one budget", async () => {
    const h = await build();
    const from = (address: string) => ({ "x-forwarded-for": address });
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      expect((await login(h, "alice", "wrong horse", from("2001:db8:1:2::a"))).statusCode).toBe(401);
    }

    expect((await login(h, "alice", "correct horse", from("2001:db8:1:2::b"))).statusCode).toBe(429);
    expect((await login(h, "alice", "correct horse", from("2001:db8:1:3::b"))).statusCode).toBe(200);
  });

  it("replaces the session the browser already held", async () => {
    const h = await build();
    const first = cookieFrom(await login(h, "alice", "correct horse"))!;
    await login(h, "alice", "correct horse", { cookie: first });
    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie: first } })).statusCode).toBe(401);
  });
});

describe("trusted proxies (0.3.0)", () => {
  const PROXY = "172.19.0.3";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function viaProxy(h: Harness, client: string, username: string, password: string) {
    return h.app.inject({
      method: "POST",
      url: "/auth/login",
      remoteAddress: PROXY,
      headers: { "x-forwarded-for": `198.51.100.250, ${client}` },
      payload: { username, password },
    });
  }

  it("reads AUTH_TRUSTED_PROXIES when the option is absent", async () => {
    vi.stubEnv("AUTH_TRUSTED_PROXIES", "10.0.0.0/8, 172.16.0.0/12");
    const h = await build();

    for (let caller = 1; caller <= 6; caller += 1) {
      const response = await viaProxy(h, `203.0.113.${caller}`, `user-${caller}`, "wrong");
      expect(response.statusCode, `caller ${caller}`).toBe(401);
    }
    expect((await viaProxy(h, "203.0.113.7", "alice", "correct horse")).statusCode).toBe(200);

    for (let i = 0; i < LOCKOUT_MAX_FAILURES - 1; i += 1) {
      await viaProxy(h, "203.0.113.1", "alice", "wrong");
    }
    expect((await viaProxy(h, "203.0.113.1", "alice", "correct horse")).statusCode).toBe(429);
  });

  it("uses the option as given, and then never reads the environment", async () => {
    vi.stubEnv("AUTH_TRUSTED_PROXIES", "172.16.0.0/12");
    const h = await build({ trustedProxies: [] });

    for (let caller = 1; caller <= LOCKOUT_MAX_FAILURES; caller += 1) {
      await viaProxy(h, `203.0.113.${caller}`, `user-${caller}`, "wrong");
    }
    expect((await viaProxy(h, "203.0.113.99", "alice", "correct horse")).statusCode).toBe(429);
  });

  it("trusts only loopback when neither is set", async () => {
    vi.stubEnv("AUTH_TRUSTED_PROXIES", undefined);
    const h = await build();
    for (let caller = 1; caller <= LOCKOUT_MAX_FAILURES; caller += 1) {
      await viaProxy(h, `203.0.113.${caller}`, `user-${caller}`, "wrong");
    }
    expect((await viaProxy(h, "203.0.113.99", "alice", "correct horse")).statusCode).toBe(429);
  });

  it("refuses to register with a malformed entry, naming where it came from", async () => {
    await expect(build({ trustedProxies: ["172.16.0.0/33"] })).rejects.toThrow(
      /wardAuth: trustedProxies: .*"172\.16\.0\.0\/33"/,
    );

    vi.stubEnv("AUTH_TRUSTED_PROXIES", "172.16.0.0/12, docker0");
    await expect(build()).rejects.toThrow(/wardAuth: AUTH_TRUSTED_PROXIES: .*"docker0"/);

    vi.stubEnv("AUTH_TRUSTED_PROXIES", "0.0.0.0/0");
    await expect(build()).rejects.toThrow(/trusts every address/);
  });

  it("keys a request on the proxy when the last forwarded element is not an address", async () => {
    const h = await build({ trustedProxies: ["172.16.0.0/12"] });
    const badLogin = (forwarded: string, username: string) =>
      h.app.inject({
        method: "POST",
        url: "/auth/login",
        remoteAddress: PROXY,
        headers: { "x-forwarded-for": forwarded },
        payload: { username, password: "wrong" },
      });

    for (let attempt = 1; attempt <= LOCKOUT_MAX_FAILURES; attempt += 1) {
      expect((await badLogin(`not-an-ip-${attempt}`, `user-${attempt}`)).statusCode).toBe(401);
    }

    expect((await badLogin("not-an-ip-6", "user-6")).statusCode).toBe(429);
    expect((await badLogin("198.51.100.70, not-an-ip", "user-7")).statusCode).toBe(429);

    expect((await badLogin("198.51.100.70", "user-8")).statusCode).toBe(401);
  });
});

describe("password change", () => {
  it("answers a wrong current password and a policy failure with their codes", async () => {
    const h = await build();
    const cookie = cookieFrom(await login(h, "alice", "correct horse"))!;
    const post = (payload: object) =>
      h.app.inject({ method: "POST", url: "/auth/password", headers: { cookie }, payload });

    const wrong = await post({ currentPassword: "wrong horse", newPassword: "battery staple" });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ error: "invalid_credentials" });

    const short = await post({ currentPassword: "correct horse", newPassword: "short" });
    expect(short.statusCode).toBe(400);
    expect(short.json()).toEqual({ error: "password_too_short" });

    expect((await h.app.inject({ method: "GET", url: "/me", headers: { cookie } })).statusCode).toBe(200);
  });

  it("counts attempts still in flight: twenty at once get five 401s and fifteen 429s", async () => {
    const h = await build();
    const cookie = cookieFrom(await login(h, "alice", "correct horse"))!;

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        h.app.inject({
          method: "POST",
          url: "/auth/password",
          headers: { cookie, "x-forwarded-for": "198.51.100.202" },
          payload: { currentPassword: `wrong horse ${i}`, newPassword: "battery staple" },
        }),
      ),
    );
    const statuses = responses.map((response) => response.statusCode);
    expect(statuses.filter((status) => status === 401)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(15);
  });
});

describe("rename", () => {
  it("renames the signed-in user, answering the session under the new name", async () => {
    const h = await build();
    const signedIn = await login(h, "alice", "correct horse");
    const cookie = cookieFrom(signedIn)!;
    const id = signedIn.json<{ user: { id: string } }>().user.id;

    const response = await h.app.inject({
      method: "POST",
      url: "/auth/username",
      headers: { cookie },
      payload: { username: "Alicia" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ user: { id, username: "Alicia" } });

    const me = await h.app.inject({ method: "GET", url: "/me", headers: { cookie } });
    expect(me.json()).toMatchObject({ user: { id, username: "Alicia" } });
    expect((await login(h, "alicia", "correct horse")).statusCode).toBe(200);
    expect((await login(h, "alice", "correct horse")).statusCode).toBe(401);
  });

  it("answers a taken name and a bad name with their codes, and throttles taken names", async () => {
    const h = await build();
    const cookie = cookieFrom(await login(h, "alice", "correct horse"))!;
    const rename = (username: unknown) =>
      h.app.inject({
        method: "POST",
        url: "/auth/username",
        headers: { cookie },
        payload: { username },
      });

    const taken = await rename("BOB");
    expect(taken.statusCode).toBe(409);
    expect(taken.json()).toEqual({ error: "username_taken" });
    expect((await rename("   ")).json()).toEqual({ error: "invalid_username" });
    expect((await rename(42)).json()).toEqual({ error: "invalid_request" });
    expect((await rename("ALICE")).statusCode).toBe(200);
    expect(await h.accounts.findUserByUsername("bob")).toMatchObject({ username: "bob" });

    for (let i = 1; i < LOCKOUT_MAX_FAILURES; i++) await rename("bob");
    expect((await rename("carol")).statusCode).toBe(429);
  });

  it("answers a name that reads the same as another user's as taken, and takes an unrelated one", async () => {
    const h = await build();
    await seedUsers(h.accounts, [
      { username: "rnodern", password: "rnodern's password", role: "member" },
      { username: "carol", password: "carol's password", role: "member" },
    ]);
    const cookie = cookieFrom(await login(h, "carol", "carol's password"))!;
    const rename = (username: string, address: string) =>
      h.app.inject({
        method: "POST",
        url: "/auth/username",
        headers: { cookie, "x-forwarded-for": address },
        payload: { username },
      });

    for (const [index, username] of ["AIice", "b0b", "аlice", "MODERN"].entries()) {
      const response = await rename(username, `198.51.100.${10 + index}`);
      expect(response.statusCode, JSON.stringify(username)).toBe(409);
      expect(response.json()).toEqual({ error: "username_taken" });
    }
    expect(await h.accounts.findUserByUsername("carol")).toMatchObject({ username: "carol" });

    const unrelated = await rename("dora", "198.51.100.20");
    expect(unrelated.statusCode).toBe(200);
    expect(unrelated.json()).toMatchObject({ user: { username: "dora" } });
  });

  it("lets a user take a name that reads the same as their own", async () => {
    const h = await build();
    const cookie = cookieFrom(await login(h, "alice", "correct horse"))!;

    const response = await h.app.inject({
      method: "POST",
      url: "/auth/username",
      headers: { cookie },
      payload: { username: "аlice" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ user: { username: "аlice" } });
  });

  it("counts renames still in flight: twenty taken names at once get five 409s and fifteen 429s", async () => {
    const db = new Database(":memory:");
    const store = createSqliteStore(db);
    const slow = {
      ...store,
      async setUsername(...args: Parameters<typeof store.setUsername>) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        store.setUsername(...args);
      },
    };
    const h = await build({ accounts: createAccounts({ store: slow, now: () => clock }) }, db);
    const cookie = cookieFrom(await login(h, "alice", "correct horse"))!;

    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        h.app.inject({
          method: "POST",
          url: "/auth/username",
          headers: { cookie, "x-forwarded-for": "198.51.100.203" },
          payload: { username: "bob" },
        }),
      ),
    );
    const statuses = responses.map((response) => response.statusCode);
    expect(statuses.filter((status) => status === 409)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(15);
  });

  it("is guarded, refuses a cross-site request, and is off when the app says so", async () => {
    const h = await build();
    const cookie = cookieFrom(await login(h, "alice", "correct horse"))!;

    const anonymous = await h.app.inject({
      method: "POST",
      url: "/auth/username",
      payload: { username: "mallory" },
    });
    expect(anonymous.statusCode).toBe(401);

    const crossSite = await h.app.inject({
      method: "POST",
      url: "/auth/username",
      headers: { cookie, origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      payload: { username: "mallory" },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(crossSite.json()).toEqual({ error: "cross_site" });
    expect(await h.accounts.findUserByUsername("mallory")).toBeUndefined();
    await h.app.close();

    const off = await build({ allowRename: false });
    const offCookie = cookieFrom(await login(off, "alice", "correct horse"))!;
    const refused = await off.app.inject({
      method: "POST",
      url: "/auth/username",
      headers: { cookie: offCookie },
      payload: { username: "mallory" },
    });
    expect(refused.statusCode).toBe(404);
    expect(await off.accounts.findUserByUsername("alice")).toBeDefined();
  });
});

describe("registration", () => {
  it("does not exist unless the app turns it on", async () => {
    const h = await build();
    const response = await h.app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { username: "carol", password: "carol's password" },
    });
    expect([401, 404]).toContain(response.statusCode);
    expect(await h.accounts.findUserByUsername("carol")).toBeUndefined();
  });

  it("creates a user with the configured role and signs them in", async () => {
    const h = await build({ registration: { role: "contributor" } });
    const response = await h.app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { username: "carol", password: "carol's password" },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ user: { username: "carol", role: "contributor" } });

    const me = await h.app.inject({
      method: "GET",
      url: "/me",
      headers: { cookie: cookieFrom(response)! },
    });
    expect(me.json()).toMatchObject({ user: { username: "carol" } });
  });

  it("answers a taken name and a bad name with their codes, and throttles the address", async () => {
    const h = await build({ registration: { role: "contributor" } });
    const register = (username: string, password = "long enough") =>
      h.app.inject({ method: "POST", url: "/auth/register", payload: { username, password } });

    expect((await register("ALICE")).json()).toEqual({ error: "username_taken" });
    expect((await register("al ice")).json()).toEqual({ error: "invalid_username" });
    expect((await register("dave", "short")).json()).toEqual({ error: "password_too_short" });
    await register("erin");
    await register("frank");
    expect((await register("grace")).statusCode).toBe(429);
  });

  it("answers a name that reads the same as another user's as taken, and creates an unrelated one", async () => {
    const h = await build({ registration: { role: "contributor" } });
    await seedUsers(h.accounts, [{ username: "rnodern", password: "rnodern's password", role: "member" }]);
    const register = (username: string, address: string) =>
      h.app.inject({
        method: "POST",
        url: "/auth/register",
        headers: { "x-forwarded-for": address },
        payload: { username, password: "long enough" },
      });

    for (const [index, username] of ["AIice", "b0b", "аlice", "MODERN"].entries()) {
      const response = await register(username, `198.51.100.${10 + index}`);
      expect(response.statusCode, JSON.stringify(username)).toBe(409);
      expect(response.json()).toEqual({ error: "username_taken" });
      expect(await h.accounts.findUserByUsername(username)).toBeUndefined();
    }

    const unrelated = await register("dora", "198.51.100.20");
    expect(unrelated.statusCode).toBe(201);
    expect(unrelated.json()).toMatchObject({ user: { username: "dora", role: "contributor" } });
  });
});
