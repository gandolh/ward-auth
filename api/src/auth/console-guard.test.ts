import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { testFastify } from "../testing/fastify.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateSigningKeyFile } from "../tokens/keygen.js";
import { newFamilyId } from "../db/refresh-tokens.js";

const ORIGIN = "https://gandolh.ro";

let dir: string;
let app: FastifyInstance;
let superuser: typeof import("./superuser.js");
let guard: typeof import("./console-guard.js");
let mintAccessToken: (subject: string, sessionId: string) => Promise<{ token: string }>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-console-guard-"));

  process.env["PORT"] = "8799";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "ward.db");
  process.env["WARD_ADMIN_USERNAME"] = "break-glass";
  process.env["WARD_ADMIN_PASSWORD"] = "a-long-random-break-glass-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = ORIGIN;
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = "api/mail-outbox";
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";

  const config = await import("../config.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  superuser = await import("./superuser.js");
  guard = await import("./console-guard.js");
  ({ mintAccessToken } = await import("../tokens/service.js"));

  app = await testFastify({ logger: false });
  app.get("/console/probe", { preHandler: guard.requireConsoleSession }, async (request, reply) => {
    const session = guard.getConsoleSession(request);
    return reply.code(200).send({ reached: true, sessionId: session?.id ?? null });
  });
  app.post("/console/probe", { preValidation: guard.requireConsoleSession }, async (_request, reply) =>
    reply.code(200).send({ reached: true }),
  );
  await app.ready();
});

afterEach(() => {
  vi.useRealTimers();
  superuser.resetConsoleSessionsForTests();
});

afterAll(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
});

function cookie(value: string): string {
  return `${superuser.CONSOLE_COOKIE_NAME}=${encodeURIComponent(value)}`;
}

describe("the console guard admits a live console session", () => {
  it("runs the route and exposes the session, which has no subject", async () => {
    const { token, session } = superuser.openConsoleSession();

    const response = await app.inject({
      method: "GET",
      url: "/console/probe",
      headers: { cookie: cookie(token) },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ reached: true, sessionId: session.id });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("slides the idle window on every admitted request", async () => {
    vi.useFakeTimers();
    const { token } = superuser.openConsoleSession();

    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(superuser.CONSOLE_SESSION_IDLE_TIMEOUT_SECONDS * 1000 - 5_000);
      const response = await app.inject({
        method: "GET",
        url: "/console/probe",
        headers: { cookie: cookie(token) },
      });
      expect(response.statusCode).toBe(200);
    }
  });
});

describe("the console guard rejects everything else with one opaque 401", () => {
  it("answers identically to a missing, malformed, unknown and expired cookie", async () => {
    vi.useFakeTimers();
    const { token: expiredToken } = superuser.openConsoleSession();
    vi.advanceTimersByTime(superuser.CONSOLE_SESSION_IDLE_TIMEOUT_SECONDS * 1000 + 1_000);

    const headers = [
      undefined,
      { cookie: "" },
      { cookie: "ward_session=irrelevant" },
      { cookie: cookie("wcs_not-a-real-token") },
      { cookie: "ward_console=%zz" },
      { cookie: cookie(expiredToken) },
    ];

    const responses = await Promise.all(
      headers.map((header) =>
        app.inject({
          method: "GET",
          url: "/console/probe",
          ...(header ? { headers: header } : {}),
        }),
      ),
    );

    for (const response of responses) {
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: "unauthorized" });
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.headers["www-authenticate"]).toBeUndefined();
    }
    expect(new Set(responses.map((response) => response.body)).size).toBe(1);
  });

  it("answers a request carrying two console cookies as signed out, even when one or both are live", async () => {
    const { token: live } = superuser.openConsoleSession();
    const { token: otherLive } = superuser.openConsoleSession();
    const signedOut = await app.inject({ method: "GET", url: "/console/probe" });

    const pairs = [
      `${cookie(live)}; ${cookie("wcs_not-a-real-token")}`,
      `${cookie("wcs_not-a-real-token")}; ${cookie(live)}`,
      `${cookie(live)}; ${cookie(otherLive)}`,
      `${cookie(live)}; ${cookie(live)}`,
      `${cookie(live)}; ward_console=%zz`,
    ];

    for (const pair of pairs) {
      for (const method of ["GET", "POST"] as const) {
        const response = await app.inject({ method, url: "/console/probe", headers: { cookie: pair } });
        expect(response.statusCode, `${method} ${pair}`).toBe(401);
        expect(response.body).toBe(signedOut.body);
        expect(response.body).not.toContain("reached");
      }
    }

    for (const token of [live, otherLive]) {
      const alone = await app.inject({ method: "GET", url: "/console/probe", headers: { cookie: cookie(token) } });
      expect(alone.statusCode).toBe(200);
    }
  });

  it("rejects an ordinary account's access token, in either cookie", async () => {
    const { token: accessToken } = await mintAccessToken("f".repeat(32), newFamilyId());
    expect(accessToken.split(".")).toHaveLength(3);

    const asConsole = await app.inject({
      method: "GET",
      url: "/console/probe",
      headers: { cookie: cookie(accessToken) },
    });
    expect(asConsole.statusCode).toBe(401);

    const asSession = await app.inject({
      method: "GET",
      url: "/console/probe",
      headers: { cookie: `ward_session=${accessToken}` },
    });
    expect(asSession.statusCode).toBe(401);

    const asBearer = await app.inject({
      method: "GET",
      url: "/console/probe",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(asBearer.statusCode).toBe(401);
  });

  it("never runs the guarded handler when it refuses", async () => {
    const response = await app.inject({ method: "GET", url: "/console/probe" });

    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain("reached");
  });

  it("does not attach a session when it refuses", async () => {
    let seen: unknown = "unset";
    const probe = await testFastify({ logger: false });
    probe.get("/console/leak", async (request, reply) => {
      seen = guard.getConsoleSession(request);
      return reply.send({ ok: true });
    });
    probe.addHook("preHandler", guard.requireConsoleSession);
    await probe.ready();

    const response = await probe.inject({ method: "GET", url: "/console/leak" });
    await probe.close();

    expect(response.statusCode).toBe(401);
    expect(seen).toBe("unset");
  });
});

describe("the console guard takes writes only from Ward's own pages", () => {
  const FOREIGN = "https://app.example.test";

  async function post(headers: Record<string, string>, withCookie = true) {
    const { token } = superuser.openConsoleSession();
    return app.inject({
      method: "POST",
      url: "/console/probe",
      headers: { ...headers, ...(withCookie ? { cookie: cookie(token) } : {}) },
      ...(headers["content-type"] === "application/json" ? { payload: "{}" } : {}),
    });
  }

  it("admits the console UI's own request: Ward's origin, same-origin fetch, JSON", async () => {
    const response = await post({
      origin: ORIGIN,
      "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "cors",
      "content-type": "application/json",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ reached: true });
  });

  it("admits a caller that sends neither header, as a script does", async () => {
    expect((await post({})).statusCode).toBe(200);
  });

  it("refuses another origin with 403 cross_site and never runs the handler", async () => {
    const refused: Record<string, string>[] = [
      { origin: FOREIGN, "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" },
      { origin: FOREIGN, "sec-fetch-site": "cross-site" },
      { origin: FOREIGN },
      { origin: "null" },
      { "sec-fetch-site": "same-site" },
      { "sec-fetch-site": "none" },
      { origin: ORIGIN, "sec-fetch-site": "same-site" },
    ];
    for (const headers of refused) {
      const response = await post(headers);
      expect(response.statusCode, JSON.stringify(headers)).toBe(403);
      expect(response.json()).toEqual({ error: "cross_site" });
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).not.toContain("reached");
    }
  });

  it("decides on headers before the cookie, so a signed-out request from another origin is a 403 too", async () => {
    const response = await post({ origin: FOREIGN, "sec-fetch-site": "same-site" }, false);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "cross_site" });
  });

  it("leaves reads alone: a GET from another origin with a live session is admitted", async () => {
    const { token } = superuser.openConsoleSession();
    const response = await app.inject({
      method: "GET",
      url: "/console/probe",
      headers: { cookie: cookie(token), origin: FOREIGN, "sec-fetch-site": "same-site" },
    });
    expect(response.statusCode).toBe(200);
  });
});
