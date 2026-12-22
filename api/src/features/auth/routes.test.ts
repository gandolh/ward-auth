import type Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const ORIGIN = "https://ward.test";
const PASSWORD = "correct-horse-battery";

let dir: string;
let app: FastifyInstance;
let db: Database.Database;
let subject: string;

let mod: {
  auth: typeof import("./routes.js");
  cookie: typeof import("../../auth/cookie.js");
  lockout: typeof import("../../auth/lockout.js");
  password: typeof import("../../auth/password.js");
  refreshTokens: typeof import("../../db/refresh-tokens.js");
  auditLog: typeof import("../../db/audit-log.js");
  users: typeof import("../../db/users.js");
  testSupport: typeof import("../../db/test-support.js");
};

interface ParsedCookie {
  name: string;
  value: string;
  path?: string;
  httpOnly: boolean;
  sameSite?: string;
  secure: boolean;
  maxAge?: string;
  expires?: string;
}

function parseSetCookie(header: string): ParsedCookie {
  const [pair, ...rest] = header.split(";") as [string, ...string[]];
  const eq = pair.indexOf("=");
  const parsed: ParsedCookie = {
    name: pair.slice(0, eq).trim(),
    value: pair.slice(eq + 1).trim(),
    httpOnly: false,
    secure: false,
  };

  for (const part of rest) {
    const trimmed = part.trim();
    const at = trimmed.indexOf("=");
    const key = (at === -1 ? trimmed : trimmed.slice(0, at)).toLowerCase();
    const value = at === -1 ? "" : trimmed.slice(at + 1);

    if (key === "path") parsed.path = value;
    else if (key === "httponly") parsed.httpOnly = true;
    else if (key === "samesite") parsed.sameSite = value;
    else if (key === "secure") parsed.secure = true;
    else if (key === "max-age") parsed.maxAge = value;
    else if (key === "expires") parsed.expires = value;
  }

  return parsed;
}

function setCookies(headers: Record<string, unknown>): Map<string, ParsedCookie> {
  const raw = headers["set-cookie"];
  const values = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const byName = new Map<string, ParsedCookie>();

  for (const value of values) {
    const parsed = parseSetCookie(String(value));
    const legacy = parsed.name === "ward_session" && parsed.path === "/";
    byName.set(legacy ? `legacy:${parsed.name}` : parsed.name, parsed);
  }

  return byName;
}

function cookieHeader(headers: Record<string, unknown>): string {
  return [...setCookies(headers).values()]
    .filter((cookie) => cookie.value.length > 0)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

async function login(
  body: { username: string; password: string },
  ip = "203.0.113.9",
): Promise<Awaited<ReturnType<FastifyInstance["inject"]>>> {
  return app.inject({
    method: "POST",
    url: "/login",
    headers: { "x-forwarded-for": ip },
    payload: body,
  });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-auth-route-"));

  process.env["PORT"] = "8791";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "unused.db");
  process.env["WARD_ADMIN_USERNAME"] = "test-superuser";
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = ORIGIN;
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = "api/mail-outbox";
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";

  const config = await import("../../config.js");
  const { generateSigningKeyFile } = await import("../../tokens/keygen.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  mod = {
    auth: await import("./routes.js"),
    cookie: await import("../../auth/cookie.js"),
    lockout: await import("../../auth/lockout.js"),
    password: await import("../../auth/password.js"),
    refreshTokens: await import("../../db/refresh-tokens.js"),
    auditLog: await import("../../db/audit-log.js"),
    users: await import("../../db/users.js"),
    testSupport: await import("../../db/test-support.js"),
  };

  db = mod.testSupport.freshDb();
  subject = mod.users.createUser(db, {
    username: "Alice",
    passwordHash: await mod.password.hashPassword(PASSWORD),
  }).subject;

  const { testFastify } = await import("../../testing/fastify.js");
  app = await testFastify({ logger: false });
  await app.register(mod.auth.authRoutes, { db });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  db?.close();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  mod.lockout.resetLockoutForTests();
});

describe("POST /login", () => {
  it("sets both cookies with exactly the documented attributes", async () => {
    const response = await login({ username: "alice", password: PASSWORD });
    expect(response.statusCode).toBe(200);

    const cookies = setCookies(response.headers);
    expect([...cookies.keys()].sort()).toEqual(["legacy:ward_session", "ward_refresh", "ward_session"]);

    const access = cookies.get("ward_session")!;
    expect(access.path).toBe("/ward-api");
    expect(access.httpOnly).toBe(true);
    expect(access.sameSite).toBe("Lax");
    expect(access.secure).toBe(true);
    expect(access.maxAge).toBe(String(15 * 60));
    expect(access.value.split(".")).toHaveLength(3);

    const refresh = cookies.get("ward_refresh")!;
    expect(refresh.path).toBe("/ward-api/refresh");
    expect(refresh.httpOnly).toBe(true);
    expect(refresh.sameSite).toBe("Lax");
    expect(refresh.secure).toBe(true);
    expect(refresh.maxAge).toBe(String(30 * 24 * 60 * 60));
    expect(refresh.value).toMatch(/^[0-9a-f]{64}$/);

    const legacy = cookies.get("legacy:ward_session")!;
    expect(legacy.value).toBe("");
    expect(legacy.maxAge).toBe("0");
    expect(legacy.secure).toBe(true);
  });

  it("returns the identity and no token in the body", async () => {
    const response = await login({ username: "alice", password: PASSWORD });
    const body = response.json<Record<string, unknown>>();

    expect(body).toEqual({
      subject,
      username: "Alice",
      emailVerified: false,
      accessTokenExpiresAt: expect.any(Number),
      refreshTokenExpiresAt: expect.any(String),
    });

    const cookies = setCookies(response.headers);
    expect(response.body).not.toContain(cookies.get("ward_session")!.value);
    expect(response.body).not.toContain(cookies.get("ward_refresh")!.value);
  });

  it("mints a token that verifies against Ward's own key set", async () => {
    const response = await login({ username: "alice", password: PASSWORD });
    const token = setCookies(response.headers).get("ward_session")!.value;

    const { verifyWardAccessToken } = await import("../../tokens/service.js");
    const claims = await verifyWardAccessToken(token);

    expect(claims.sub).toBe(subject);
    expect(claims.iss).toBe(ORIGIN);
    expect(claims.exp - claims.iat).toBe(15 * 60);
  });

  it("stores the refresh token only as a hash", async () => {
    const response = await login({ username: "alice", password: PASSWORD });
    const presented = setCookies(response.headers).get("ward_refresh")!.value;

    const dump = JSON.stringify(db.prepare("SELECT * FROM refresh_tokens").all());
    expect(dump).not.toContain(presented);
    expect(mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(presented))).toBeDefined();
  });

  it("accepts any casing of the username", async () => {
    for (const username of ["alice", "ALICE", "AlIcE"]) {
      const response = await login({ username, password: PASSWORD });
      expect(response.statusCode).toBe(200);
    }
  });

  it("answers 401 identically for an unknown username and a wrong password", async () => {
    const unknown = await login({ username: "nobody", password: PASSWORD });
    const wrong = await login({ username: "alice", password: "wrong-password" });

    expect(unknown.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
    expect(unknown.json()).toEqual({ error: "invalid_credentials" });
    expect(wrong.json()).toEqual({ error: "invalid_credentials" });
    expect(unknown.headers["set-cookie"]).toBeUndefined();
    expect(wrong.headers["set-cookie"]).toBeUndefined();
  });

  it("rejects a malformed body without counting it toward the lockout", async () => {
    for (let i = 0; i < 10; i += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/login",
        headers: { "x-forwarded-for": "203.0.113.50" },
        payload: { username: "alice" },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "invalid_request" });
    }

    const good = await login({ username: "alice", password: PASSWORD }, "203.0.113.50");
    expect(good.statusCode).toBe(200);
  });

  it("answers a malformed /refresh body as no credential, spending no /login budget", async () => {
    for (const payload of [{ refreshToken: 5 }, { refreshToken: "" }, [1]]) {
      for (let i = 0; i < 4; i += 1) {
        const response = await app.inject({
          method: "POST",
          url: "/refresh",
          headers: { "x-forwarded-for": "203.0.113.52" },
          payload,
        });
        expect(response.statusCode).toBe(401);
        expect(response.body).toBe('{"error":"invalid_refresh"}');
      }
    }

    const good = await login({ username: "alice", password: PASSWORD }, "203.0.113.52");
    expect(good.statusCode).toBe(200);
  });

  it("does not echo the submitted password back in a validation error", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/login",
      headers: { "x-forwarded-for": "203.0.113.51" },
      payload: { username: "alice", password: 12345 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain("12345");
  });

  it("refuses a disabled account only after the password has been proved", async () => {
    const disabled = mod.users.createUser(db, {
      username: "dormant",
      passwordHash: await mod.password.hashPassword(PASSWORD),
    });
    mod.users.setDisabled(db, disabled.subject, true);

    const wrong = await login({ username: "dormant", password: "nope" }, "203.0.113.60");
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ error: "invalid_credentials" });

    const right = await login({ username: "dormant", password: PASSWORD }, "203.0.113.61");
    expect(right.statusCode).toBe(403);
    expect(right.json()).toEqual({ error: "account_disabled" });
    expect(right.headers["set-cookie"]).toBeUndefined();
    expect(mod.refreshTokens.listLiveTokensForSubject(db, disabled.subject)).toEqual([]);
  });

  it("audits a success, and a failure only for an account that exists", async () => {
    const before = mod.auditLog.countAudit(db);

    await login({ username: "alice", password: PASSWORD }, "203.0.113.70");
    await login({ username: "alice", password: "wrong" }, "203.0.113.71");
    await login({ username: "no-such-person", password: "wrong" }, "203.0.113.72");

    expect(mod.auditLog.countAudit(db) - before).toBe(2);

    const added = mod.auditLog.listAudit(db, { limit: 2 });
    const actions = added.map((row) => row.action).sort();
    expect(actions).toEqual(["session.login", "session.login_failed"]);

    const failure = added.find((row) => row.action === "session.login_failed")!;
    expect(failure.actor_subject).toBe(subject);
    expect(failure.detail).toContain("203.0.113.71");
  });
});

describe("the IP lockout", () => {
  it("gives the sixth failure from one address a 429, and a different address still works", async () => {
    const attacker = "198.51.100.7";

    for (let i = 0; i < 5; i += 1) {
      const response = await login({ username: "alice", password: "wrong" }, attacker);
      expect(response.statusCode).toBe(401);
    }

    const sixth = await login({ username: "alice", password: "wrong" }, attacker);
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json()).toEqual({
      error: "too_many_attempts",
      retryAfterSeconds: expect.any(Number),
    });
    expect(Number(sixth.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(sixth.headers["retry-after"])).toBeLessThanOrEqual(15 * 60);

    const correctButLocked = await login({ username: "alice", password: PASSWORD }, attacker);
    expect(correctButLocked.statusCode).toBe(429);

    const elsewhere = await login({ username: "alice", password: PASSWORD }, "198.51.100.99");
    expect(elsewhere.statusCode).toBe(200);
  });

  it("a success clears the counter", async () => {
    const ip = "198.51.100.8";

    for (let i = 0; i < 4; i += 1) {
      expect((await login({ username: "alice", password: "wrong" }, ip)).statusCode).toBe(401);
    }
    expect((await login({ username: "alice", password: PASSWORD }, ip)).statusCode).toBe(200);

    for (let i = 0; i < 5; i += 1) {
      expect((await login({ username: "alice", password: "wrong" }, ip)).statusCode).toBe(401);
    }
    expect((await login({ username: "alice", password: "wrong" }, ip)).statusCode).toBe(429);
  });

  it("does not delay the refusal", async () => {
    const ip = "198.51.100.9";
    for (let i = 0; i < 5; i += 1) await login({ username: "alice", password: "wrong" }, ip);

    const start = performance.now();
    const response = await login({ username: "alice", password: "wrong" }, ip);
    const elapsed = performance.now() - start;

    expect(response.statusCode).toBe(429);
    expect(elapsed).toBeLessThan(20);
  });

  it("keys on the last X-Forwarded-For element, which a client cannot spoof", async () => {
    const ip = "198.51.100.10";
    for (let i = 0; i < 5; i += 1) await login({ username: "alice", password: "wrong" }, ip);

    const spoofed = await app.inject({
      method: "POST",
      url: "/login",
      headers: { "x-forwarded-for": `1.2.3.4, ${ip}` },
      payload: { username: "alice", password: "wrong" },
    });

    expect(spoofed.statusCode).toBe(429);
  });

  it("counts attempts still in flight: twenty at once from one address get five 401s and fifteen 429s", async () => {
    const ip = "198.51.100.200";

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) => login({ username: "alice", password: `wrong-${i}` }, ip)),
    );
    const statuses = responses.map((response) => response.statusCode);

    expect(statuses.filter((status) => status === 401)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(15);

    expect((await login({ username: "alice", password: PASSWORD }, ip)).statusCode).toBe(429);
  });

  it("counts every address in one IPv6 /64 against one budget", async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await login({ username: "alice", password: "wrong" }, "2001:db8:1:2::a")).statusCode).toBe(401);
    }

    expect((await login({ username: "alice", password: "wrong" }, "2001:db8:1:2::b")).statusCode).toBe(429);
    expect((await login({ username: "alice", password: "wrong" }, "2001:db8:1:3::b")).statusCode).toBe(401);

    const failure = mod.auditLog.listAudit(db, { action: "session.login_failed", limit: 1 })[0]!;
    expect(JSON.parse(failure.detail!)).toMatchObject({ ip: "2001:db8:1:3::b" });
  });

  it("frees the slot of an attempt that succeeded or never parsed", async () => {
    const ip = "198.51.100.201";

    const settled = await Promise.all([
      ...Array.from({ length: 3 }, () => login({ username: "alice", password: PASSWORD }, ip)),
      ...Array.from({ length: 2 }, () =>
        app.inject({ method: "POST", url: "/login", headers: { "x-forwarded-for": ip }, payload: { username: "" } }),
      ),
    ]);
    expect(settled.map((response) => response.statusCode).sort()).toEqual([200, 200, 200, 400, 400]);

    for (let i = 0; i < 5; i += 1) {
      expect((await login({ username: "alice", password: "wrong" }, ip)).statusCode).toBe(401);
    }
    expect((await login({ username: "alice", password: "wrong" }, ip)).statusCode).toBe(429);
  });
});

describe("timing: an unknown username costs the same as a wrong password", () => {
  it("both paths pay the KDF, within an order of magnitude of each other", async () => {
    const samples = 5;
    const measure = async (username: string, ipBase: string): Promise<number[]> => {
      const durations: number[] = [];
      for (let i = 0; i < samples; i += 1) {
        mod.lockout.resetLockoutForTests();
        const start = performance.now();
        await login({ username, password: "definitely-not-the-password" }, `${ipBase}.${i}`);
        durations.push(performance.now() - start);
      }
      return durations.sort((a, b) => a - b);
    };

    await login({ username: "alice", password: "wrong" }, "203.0.113.200");
    mod.lockout.resetLockoutForTests();

    const wrongPassword = await measure("alice", "192.0.2.1");
    const unknownUser = await measure("definitely-no-such-account", "192.0.2.2");

    const median = (values: number[]): number => values[Math.floor(values.length / 2)]!;
    const wrong = median(wrongPassword);
    const unknown = median(unknownUser);

    expect(unknown).toBeGreaterThan(wrong / 4);

    expect(wrong).toBeGreaterThan(unknown / 4);
  });
});

describe("POST /refresh", () => {
  it("rotates: a new access token, a new refresh token, both cookies reset", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.100");
    const first = setCookies(loggedIn.headers);

    const refreshed = await app.inject({
      method: "POST",
      url: "/refresh",
      headers: { cookie: cookieHeader(loggedIn.headers) },
    });

    expect(refreshed.statusCode).toBe(200);
    const second = setCookies(refreshed.headers);

    expect(second.get("ward_session")!.value).not.toBe(first.get("ward_session")!.value);
    expect(second.get("ward_refresh")!.value).not.toBe(first.get("ward_refresh")!.value);

    expect(second.get("ward_session")!.path).toBe("/ward-api");
    expect(second.get("legacy:ward_session")!.maxAge).toBe("0");
    expect(second.get("ward_refresh")!.path).toBe("/ward-api/refresh");
    expect(second.get("ward_refresh")!.httpOnly).toBe(true);
    expect(second.get("ward_refresh")!.secure).toBe(true);

    expect(Number(second.get("ward_refresh")!.maxAge)).toBeLessThanOrEqual(30 * 24 * 60 * 60);

    expect(refreshed.json<Record<string, unknown>>()).toEqual({
      subject,
      accessTokenExpiresAt: expect.any(Number),
      refreshTokenExpiresAt: expect.any(String),
    });
  });

  it("reads the token from the cookie, and from a body field for a non-browser client", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.101");
    const token = setCookies(loggedIn.headers).get("ward_refresh")!.value;

    const response = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: token },
    });

    expect(response.statusCode).toBe(200);
  });

  it("replaying a token whose family has moved on revokes the family", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.102");
    const r1 = setCookies(loggedIn.headers).get("ward_refresh")!.value;
    const familyId = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(r1))!.family_id;

    const first = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: r1 },
    });
    expect(first.statusCode).toBe(200);
    const r2 = setCookies(first.headers).get("ward_refresh")!.value;

    const second = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: r2 },
    });
    expect(second.statusCode).toBe(200);
    const r3 = setCookies(second.headers).get("ward_refresh")!.value;

    const replay = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: r1 },
    });

    expect(replay.statusCode).toBe(401);
    expect(replay.json()).toEqual({ error: "invalid_refresh" });

    const cleared = setCookies(replay.headers);
    expect(cleared.get("ward_session")!.value).toBe("");
    expect(cleared.get("ward_session")!.maxAge).toBe("0");
    expect(cleared.get("ward_refresh")!.value).toBe("");
    expect(cleared.get("ward_refresh")!.maxAge).toBe("0");

    const withR3 = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: r3 },
    });
    expect(withR3.statusCode).toBe(401);

    const family = mod.refreshTokens.listFamily(db, familyId);
    expect(family).toHaveLength(3);
    for (const member of family) {
      expect(member.revoked_at).not.toBeNull();
    }
    expect(mod.refreshTokens.listLiveTokensForSubject(db, subject).filter((row) => row.family_id === familyId)).toEqual(
      [],
    );

    const audit = mod.auditLog.listAudit(db, { action: "session.reuse_detected" });
    expect(audit.some((row) => row.target_id === familyId)).toBe(true);
  });

  it("refuses an expired refresh token", async () => {
    const expired = mod.refreshTokens.generateRefreshToken();
    mod.refreshTokens.insertRefreshToken(db, {
      tokenHash: mod.refreshTokens.hashRefreshToken(expired),
      subject,
      familyId: mod.refreshTokens.newFamilyId(),
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });

    const response = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: expired },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "invalid_refresh" });
  });

  it("refuses a refresh token for a disabled account", async () => {
    const dormant = mod.users.createUser(db, {
      username: "sleeper",
      passwordHash: await mod.password.hashPassword(PASSWORD),
    });

    const loggedIn = await login({ username: "sleeper", password: PASSWORD }, "203.0.113.103");
    const token = setCookies(loggedIn.headers).get("ward_refresh")!.value;

    mod.users.setDisabled(db, dormant.subject, true);

    const response = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: token },
    });

    expect(response.statusCode).toBe(401);
    expect(mod.refreshTokens.listLiveTokensForSubject(db, dormant.subject)).toEqual([]);
  });

  it("refuses an unknown token and clears the cookies", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: "f".repeat(64) },
    });

    expect(response.statusCode).toBe(401);
    expect(setCookies(response.headers).get("ward_refresh")!.maxAge).toBe("0");
  });

  it("refuses a request with no refresh token at all", async () => {
    const response = await app.inject({ method: "POST", url: "/refresh" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "invalid_refresh" });
  });

  it("ignores a cleared cookie rather than treating the empty string as a token", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/refresh",
      headers: { cookie: "ward_refresh=; ward_session=" },
    });

    expect(response.statusCode).toBe(401);
  });
});

describe("POST /logout", () => {
  it("leaves no live refresh row and no usable cookie", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.110");
    const token = setCookies(loggedIn.headers).get("ward_refresh")!.value;

    const response = await app.inject({
      method: "POST",
      url: "/logout",
      headers: { cookie: cookieHeader(loggedIn.headers) },
    });

    expect(response.statusCode).toBe(204);

    const cleared = setCookies(response.headers);
    expect(cleared.get("ward_session")!.value).toBe("");
    expect(cleared.get("ward_session")!.path).toBe("/ward-api");
    expect(cleared.get("ward_session")!.secure).toBe(true);
    expect(cleared.get("legacy:ward_session")!.value).toBe("");
    expect(cleared.get("legacy:ward_session")!.maxAge).toBe("0");
    expect(cleared.get("ward_session")!.maxAge).toBe("0");
    expect(cleared.get("ward_session")!.expires).toContain("1970");
    expect(cleared.get("ward_refresh")!.value).toBe("");
    expect(cleared.get("ward_refresh")!.path).toBe("/ward-api/refresh");
    expect(cleared.get("ward_refresh")!.secure).toBe(true);
    expect(cleared.get("ward_refresh")!.maxAge).toBe("0");

    const row = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(token));
    expect(row?.revoked_reason).toBe("logout");
    expect(
      mod.refreshTokens.listLiveTokensForSubject(db, subject).filter((live) => live.family_id === row!.family_id),
    ).toEqual([]);

    const after = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: token },
    });
    expect(after.statusCode).toBe(401);
  });

  /**
   * The cookies a browser actually attaches to a request for `publicPath`:
   * only those whose `Path` path-matches it (RFC 6265 §5.1.4). The test above
   * sends both cookies everywhere, which is how "Sign out does nothing" hid:
   * no browser ever sent the refresh cookie to `/ward-api/logout`.
   */
  function browserCookies(headers: Record<string, unknown>, publicPath: string): string {
    const pathMatches = (cookiePath: string) =>
      publicPath === cookiePath ||
      (publicPath.startsWith(cookiePath) && (cookiePath.endsWith("/") || publicPath.charAt(cookiePath.length) === "/"));
    return [...setCookies(headers).entries()]
      .filter(([, c]) => pathMatches(c.path ?? "/"))
      .map(([name, c]) => `${name}=${c.value}`)
      .join("; ");
  }

  it("a browser never sends the refresh cookie to /ward-api/logout", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.114");
    expect(browserCookies(loggedIn.headers, "/ward-api/logout")).not.toContain("ward_refresh=");
    expect(browserCookies(loggedIn.headers, "/ward-api/refresh/logout")).toContain("ward_refresh=");
    expect(browserCookies(loggedIn.headers, "/ward-api/refresh/login")).toContain("ward_refresh=");
  });

  it("ends the session from the cookies a browser sends to /ward-api/refresh/logout", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.115");
    const token = setCookies(loggedIn.headers).get("ward_refresh")!.value;

    const response = await app.inject({
      method: "POST",
      url: "/refresh/logout",
      headers: { cookie: browserCookies(loggedIn.headers, "/ward-api/refresh/logout") },
    });

    expect(response.statusCode).toBe(204);
    expect(setCookies(response.headers).get("ward_refresh")!.maxAge).toBe("0");
    expect(setCookies(response.headers).get("ward_session")!.maxAge).toBe("0");
    const row = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(token));
    expect(row?.revoked_reason).toBe("logout");
  });

  it("answers 204 whether or not the presented token was real", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.113");
    const real = setCookies(loggedIn.headers).get("ward_refresh")!.value;

    for (const payload of [{ refreshToken: real }, { refreshToken: "f".repeat(64) }, { refreshToken: "not-a-token" }]) {
      const response = await app.inject({ method: "POST", url: "/logout", payload });
      expect(response.statusCode).toBe(204);
      expect(setCookies(response.headers).size).toBe(3);
    }
  });

  it("signs out this device only", async () => {
    const laptop = await login({ username: "alice", password: PASSWORD }, "203.0.113.111");
    const phone = await login({ username: "alice", password: PASSWORD }, "203.0.113.112");

    await app.inject({
      method: "POST",
      url: "/logout",
      headers: { cookie: cookieHeader(laptop.headers) },
    });

    const phoneToken = setCookies(phone.headers).get("ward_refresh")!.value;
    const stillWorks = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: phoneToken },
    });

    expect(stillWorks.statusCode).toBe(200);
  });
});

describe("a request carrying more than one ward_refresh value", () => {
  let other: string;

  beforeAll(async () => {
    other = mod.users.createUser(db, {
      username: "Bob",
      passwordHash: await mod.password.hashPassword(PASSWORD),
    }).subject;
  });

  async function twoSessions(ip: string): Promise<{ alice: string; bob: string }> {
    const alice = await login({ username: "alice", password: PASSWORD }, ip);
    const bob = await login({ username: "bob", password: PASSWORD }, ip);
    return {
      alice: setCookies(alice.headers).get("ward_refresh")!.value,
      bob: setCookies(bob.headers).get("ward_refresh")!.value,
    };
  }

  function familyOf(token: string): string {
    return mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(token))!.family_id;
  }

  function liveRows(owner: string, family: string) {
    return mod.refreshTokens.listLiveTokensForSubject(db, owner).filter((row) => row.family_id === family);
  }

  function refreshCookies(values: string[]): string {
    return values.map((value) => `ward_refresh=${value}`).join("; ");
  }

  it("signing out ends the family of every value, whichever comes first", async () => {
    for (const bobFirst of [true, false]) {
      const { alice, bob } = await twoSessions("203.0.113.130");
      const response = await app.inject({
        method: "POST",
        url: "/refresh/logout",
        headers: { cookie: refreshCookies(bobFirst ? [bob, alice] : [alice, bob]) },
      });

      expect(response.statusCode).toBe(204);
      const raw = ([] as string[]).concat(response.headers["set-cookie"] as string | string[]);
      expect(raw).toHaveLength(3);
      for (const header of raw) expect(header.toLowerCase()).not.toContain("domain=");
      expect(setCookies(response.headers).get("ward_refresh")!.maxAge).toBe("0");

      expect(liveRows(subject, familyOf(alice)), `bob first: ${bobFirst}`).toEqual([]);
      expect(liveRows(other, familyOf(bob)), `bob first: ${bobFirst}`).toEqual([]);
    }
  });

  it("signing in ends the family of every value as a sign-out does, whichever comes first", async () => {
    for (const bobFirst of [true, false]) {
      const { alice, bob } = await twoSessions("203.0.113.134");
      const response = await app.inject({
        method: "POST",
        url: "/refresh/login",
        headers: { cookie: refreshCookies(bobFirst ? [bob, alice] : [alice, bob]) },
        payload: { username: "alice", password: PASSWORD },
      });

      expect(response.statusCode).toBe(200);
      for (const token of [alice, bob]) {
        const row = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(token));
        expect(row?.revoked_reason, `bob first: ${bobFirst}`).toBe("logout");
      }
      const opened = setCookies(response.headers).get("ward_refresh")!.value;
      expect(liveRows(subject, familyOf(opened)), `bob first: ${bobFirst}`).toHaveLength(1);
    }
  });

  it("/refresh answers 401, rotates neither, and clears nothing, whichever comes first", async () => {
    const { alice, bob } = await twoSessions("203.0.113.131");

    for (const values of [
      [bob, alice],
      [alice, bob],
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/refresh",
        headers: { cookie: refreshCookies(values) },
      });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: "invalid_refresh" });
      expect(response.headers["set-cookie"]).toBeUndefined();
    }

    for (const token of [alice, bob]) {
      const alone = await app.inject({
        method: "POST",
        url: "/refresh",
        headers: { cookie: refreshCookies([token]) },
      });
      expect(alone.statusCode).toBe(200);
    }
  });

  it("/refresh answers 401 for two values from one family, rotated or not", async () => {
    const loggedIn = await login({ username: "bob", password: PASSWORD }, "203.0.113.132");
    const r1 = setCookies(loggedIn.headers).get("ward_refresh")!.value;
    const rotated = await app.inject({ method: "POST", url: "/refresh", payload: { refreshToken: r1 } });
    expect(rotated.statusCode).toBe(200);
    const r2 = setCookies(rotated.headers).get("ward_refresh")!.value;

    for (const values of [
      [r1, r2],
      [r2, r1],
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/refresh",
        headers: { cookie: refreshCookies(values) },
      });
      expect(response.statusCode).toBe(401);
      expect(response.headers["set-cookie"]).toBeUndefined();
    }
  });
});

describe("the same-token refresh race", () => {
  it("leaves the session alive, with the winner's R2 still usable", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.130");
    const r1 = setCookies(loggedIn.headers).get("ward_refresh")!.value;
    const familyId = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(r1))!.family_id;

    const [a, b] = await Promise.all([
      app.inject({ method: "POST", url: "/refresh", payload: { refreshToken: r1 } }),
      app.inject({ method: "POST", url: "/refresh", payload: { refreshToken: r1 } }),
    ]);

    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 401]);

    const winner = a.statusCode === 200 ? a : b;
    const loser = a.statusCode === 200 ? b : a;

    expect(loser.json()).toEqual({ error: "invalid_refresh" });

    const r2 = setCookies(winner.headers).get("ward_refresh")!.value;

    const live = mod.refreshTokens.listLiveTokensForSubject(db, subject).filter((row) => row.family_id === familyId);
    expect(live).toHaveLength(1);
    expect(live[0]!.token_hash).toBe(mod.refreshTokens.hashRefreshToken(r2));

    const next = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: r2 },
    });
    expect(next.statusCode).toBe(200);
  });

  it("records session.refresh_raced with the presenter's address, and no theft alarm", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.131");
    const r1 = setCookies(loggedIn.headers).get("ward_refresh")!.value;
    const familyId = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(r1))!.family_id;

    const [first, second] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/refresh",
        headers: { "x-forwarded-for": "203.0.113.131" },
        payload: { refreshToken: r1 },
      }),
      app.inject({
        method: "POST",
        url: "/refresh",
        headers: { "x-forwarded-for": "203.0.113.131" },
        payload: { refreshToken: r1 },
      }),
    ]);

    const winner = first.statusCode === 200 ? first : second;
    const loser = first.statusCode === 200 ? second : first;
    expect([winner.statusCode, loser.statusCode]).toEqual([200, 401]);
    expect(loser.headers["set-cookie"]).toBeUndefined();
    expect(loser.json()).toEqual({ error: "invalid_refresh" });

    const r2 = setCookies(winner.headers).get("ward_refresh")!.value;
    const afterRace = await app.inject({
      method: "POST",
      url: "/refresh",
      headers: { "x-forwarded-for": "203.0.113.131" },
      payload: { refreshToken: r2 },
    });
    expect(afterRace.statusCode).toBe(200);

    const raced = mod.auditLog
      .listAudit(db, { action: "session.refresh_raced" })
      .filter((row) => row.target_id === familyId);
    expect(raced).toHaveLength(1);
    expect(JSON.parse(raced[0]!.detail!)).toMatchObject({ ip: "203.0.113.131" });

    expect(
      mod.auditLog.listAudit(db, { action: "session.reuse_detected" }).filter((row) => row.target_id === familyId),
    ).toEqual([]);
  });

  it("records the presenter's address on a genuine reuse too", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.132");
    const r1 = setCookies(loggedIn.headers).get("ward_refresh")!.value;
    const familyId = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(r1))!.family_id;

    const first = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: r1 },
    });
    const r2 = setCookies(first.headers).get("ward_refresh")!.value;
    await app.inject({ method: "POST", url: "/refresh", payload: { refreshToken: r2 } });

    await app.inject({
      method: "POST",
      url: "/refresh",
      headers: { "x-forwarded-for": "185.220.101.99" },
      payload: { refreshToken: r1 },
    });

    const rows = mod.auditLog
      .listAudit(db, { action: "session.reuse_detected" })
      .filter((row) => row.target_id === familyId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.detail!)).toMatchObject({ ip: "185.220.101.99" });
  });

  it("writes one reuse row per family however many times the token is replayed", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.133");
    const r1 = setCookies(loggedIn.headers).get("ward_refresh")!.value;
    const familyId = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(r1))!.family_id;

    const first = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: r1 },
    });
    const r2 = setCookies(first.headers).get("ward_refresh")!.value;
    await app.inject({ method: "POST", url: "/refresh", payload: { refreshToken: r2 } });

    for (let i = 0; i < 25; i += 1) {
      const replay = await app.inject({
        method: "POST",
        url: "/refresh",
        payload: { refreshToken: r1 },
      });
      expect(replay.statusCode).toBe(401);
    }

    expect(
      mod.auditLog.listAudit(db, { action: "session.reuse_detected" }).filter((row) => row.target_id === familyId),
    ).toHaveLength(1);
  });
});

describe("a success only forgives its own account's failures", () => {
  it("does not let one valid account buy unlimited guessing at another", async () => {
    const ip = "198.51.100.40";
    mod.users.createUser(db, {
      username: "attacker",
      passwordHash: await mod.password.hashPassword(PASSWORD),
    });

    let accepted = 0;
    let refused = false;

    for (let round = 0; round < 10 && !refused; round += 1) {
      for (let guess = 0; guess < 4; guess += 1) {
        const attempt = await login({ username: "alice", password: `guess-${round}-${guess}` }, ip);
        if (attempt.statusCode === 429) {
          refused = true;
          break;
        }
        expect(attempt.statusCode).toBe(401);
        accepted += 1;
      }
      if (refused) break;

      const own = await login({ username: "attacker", password: PASSWORD }, ip);
      if (own.statusCode === 429) {
        refused = true;
        break;
      }
      expect(own.statusCode).toBe(200);
    }

    expect(refused, "the guessing loop must reach a 429").toBe(true);
    expect(accepted).toBeLessThanOrEqual(mod.lockout.LOCKOUT_MAX_FAILURES);
  });

  it("still clears the counter for the account that authenticated", async () => {
    const ip = "198.51.100.41";

    for (let i = 0; i < 4; i += 1) {
      expect((await login({ username: "alice", password: "wrong" }, ip)).statusCode).toBe(401);
    }
    expect((await login({ username: "alice", password: PASSWORD }, ip)).statusCode).toBe(200);

    for (let i = 0; i < 5; i += 1) {
      expect((await login({ username: "alice", password: "wrong" }, ip)).statusCode).toBe(401);
    }
    expect((await login({ username: "alice", password: "wrong" }, ip)).statusCode).toBe(429);
  });
});

describe("a mint failure leaves nothing behind", () => {
  it("writes no refresh row when the access token cannot be minted", async () => {
    const { rename } = await import("node:fs/promises");
    const tokens = await import("../../tokens/service.js");
    const keyPath = process.env["WARD_SIGNING_KEY_PATH"]!;
    const stashed = `${keyPath}.stashed`;

    const victim = mod.users.createUser(db, {
      username: "mint-failure",
      passwordHash: await mod.password.hashPassword(PASSWORD),
    });

    await rename(keyPath, stashed);
    tokens.resetTokenServiceForTests();

    try {
      const response = await login({ username: "mint-failure", password: PASSWORD }, "198.51.100.50");

      expect(response.statusCode).toBe(500);
      expect(mod.refreshTokens.listLiveTokensForSubject(db, victim.subject)).toEqual([]);
      expect(response.headers["set-cookie"]).toBeUndefined();
    } finally {
      await rename(stashed, keyPath);
      tokens.resetTokenServiceForTests();
    }

    const after = await login({ username: "mint-failure", password: PASSWORD }, "198.51.100.51");
    expect(after.statusCode).toBe(200);
  });
});

describe("cross-site requests cannot touch the session cookies", () => {
  const crossSiteForm = {
    "content-type": "text/plain",
    "sec-fetch-site": "cross-site",
    origin: "https://evil.example",
  };

  it("emits no Set-Cookie for a cross-site text/plain POST to /logout", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/logout",
      headers: crossSiteForm,
      payload: "refreshToken=whatever",
    });

    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "cross_site" });
  });

  it("emits no Set-Cookie for a cross-site POST to /refresh", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/refresh",
      headers: crossSiteForm,
      payload: "refreshToken=whatever",
    });

    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.statusCode).toBe(403);
  });

  it("refuses a sign-in at /refresh/login from another origin, ends nothing and counts no attempt", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.142");
    const token = setCookies(loggedIn.headers).get("ward_refresh")!.value;
    const signIn = (headers: Record<string, string>) =>
      app.inject({
        method: "POST",
        url: "/refresh/login",
        headers: { cookie: `ward_refresh=${token}`, "x-forwarded-for": "203.0.113.142", ...headers },
        payload: { username: "alice", password: PASSWORD },
      });

    for (let n = 0; n < 20; n++) {
      const response = await signIn({ "sec-fetch-site": "same-site", origin: "https://app.example" });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "cross_site" });
      expect(response.headers["set-cookie"]).toBeUndefined();
    }

    const row = mod.refreshTokens.findRefreshToken(db, mod.refreshTokens.hashRefreshToken(token));
    expect(row?.revoked_at).toBeNull();
    expect((await signIn({ "sec-fetch-site": "same-origin", origin: ORIGIN })).statusCode).toBe(200);
  });

  it("refuses on Sec-Fetch-Site alone, and on a mismatched Origin alone", async () => {
    for (const headers of [
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      { "sec-fetch-site": "none" },
      { origin: "https://evil.example" },
      { origin: "null" },
    ]) {
      const response = await app.inject({ method: "POST", url: "/logout", headers });
      expect(response.statusCode, JSON.stringify(headers)).toBe(403);
      expect(response.headers["set-cookie"]).toBeUndefined();
    }
  });

  it("still clears both cookies for a same-origin logout with a real token", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.140");

    const response = await app.inject({
      method: "POST",
      url: "/logout",
      headers: {
        cookie: cookieHeader(loggedIn.headers),
        "sec-fetch-site": "same-origin",
        origin: ORIGIN,
      },
    });

    expect(response.statusCode).toBe(204);
    const cleared = setCookies(response.headers);
    expect(cleared.get("ward_session")!.maxAge).toBe("0");
    expect(cleared.get("ward_refresh")!.maxAge).toBe("0");
  });

  it("still serves a header-less non-browser client", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.141");
    const token = setCookies(loggedIn.headers).get("ward_refresh")!.value;

    const refreshed = await app.inject({
      method: "POST",
      url: "/refresh",
      payload: { refreshToken: token },
    });
    expect(refreshed.statusCode).toBe(200);

    const rotated = setCookies(refreshed.headers).get("ward_refresh")!.value;
    const loggedOut = await app.inject({
      method: "POST",
      url: "/logout",
      payload: { refreshToken: rotated },
    });
    expect(loggedOut.statusCode).toBe(204);
  });

  it("clears nothing when the request presented no token at all", async () => {
    const logout = await app.inject({ method: "POST", url: "/logout" });
    expect(logout.statusCode).toBe(204);
    expect(logout.headers["set-cookie"]).toBeUndefined();

    const refresh = await app.inject({ method: "POST", url: "/refresh" });
    expect(refresh.statusCode).toBe(401);
    expect(refresh.json()).toEqual({ error: "invalid_refresh" });
    expect(refresh.headers["set-cookie"]).toBeUndefined();
  });
});

describe("the exported surface other modules consume", () => {
  it("registers with no options at all — the shape app.ts will use", async () => {
    const { existsSync } = await import("node:fs");
    const { testFastify } = await import("../../testing/fastify.js");

    const bare = await testFastify({ logger: false });
    await bare.register(mod.auth.authRoutes);
    await bare.ready();

    for (const url of ["/login", "/refresh/login", "/refresh", "/logout"]) {
      expect(bare.hasRoute({ method: "POST", url })).toBe(true);
      expect(bare.hasRoute({ method: "GET", url })).toBe(false);
    }
    expect(existsSync(process.env["WARD_DB_PATH"]!)).toBe(false);

    await bare.close();
  });

  it("re-exports the cookie names, so nothing hard-codes them", () => {
    expect(mod.auth.ACCESS_COOKIE_NAME).toBe(mod.cookie.ACCESS_COOKIE_NAME);
    expect(mod.auth.REFRESH_COOKIE_NAME).toBe(mod.cookie.REFRESH_COOKIE_NAME);
  });

  it("the access token can be read off a request with readCookie", async () => {
    const loggedIn = await login({ username: "alice", password: PASSWORD }, "203.0.113.120");
    const header = cookieHeader(loggedIn.headers);

    const token = mod.cookie.readCookie(header, mod.cookie.ACCESS_COOKIE_NAME);
    expect(token).toBeDefined();

    const { verifyWardAccessToken } = await import("../../tokens/service.js");
    expect((await verifyWardAccessToken(token!)).sub).toBe(subject);
  });
});
