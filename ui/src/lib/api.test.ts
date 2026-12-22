import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { errorCodeFrom, getAccount, refresh, retryAfterFrom } from "./api.js";

describe("a Ward that is slow to answer", () => {
  let server: Server | undefined;

  /** The page's own fetch against a real server, with every time limit twenty times shorter. */
  async function ward(listener: RequestListener): Promise<void> {
    server = createServer(listener).listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const realFetch = fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => realFetch(`http://127.0.0.1:${port}${url}`, init));
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => timeout(ms / 20));
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    server?.closeAllConnections();
    server?.close();
  });

  it("is unreachable when no answer comes", async () => {
    await ward(() => {});
    await expect(getAccount()).rejects.toMatchObject({ code: "unreachable", status: 0 });
  });

  it("is unreachable when the answer stops after its headers", async () => {
    await ward((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"subject":');
    });
    await expect(getAccount()).rejects.toMatchObject({ code: "unreachable", status: 0 });
  });

  it("still gets the answer of a refresh that takes longer than the other calls may", async () => {
    await ward((_request, response) => {
      setTimeout(() => response.end('{"subject":"s"}'), 1_000);
    });
    await expect(refresh()).resolves.toEqual({ subject: "s" });
  });
});

describe("errorCodeFrom", () => {
  const known = [
    "invalid_request",
    "invalid_credentials",
    "account_disabled",
    "too_many_attempts",
    "invalid_refresh",
    "cross_site",
    "registration_closed",
    "username_taken",
    "password_too_short",
    "password_too_long",
    "expired_token",
    "invalid_token",
    "unauthorized",
  ] as const;

  for (const code of known) {
    it(`passes ${code} through`, () => {
      expect(errorCodeFrom({ error: code })).toBe(code);
    });
  }

  const junk: ReadonlyArray<{ body: unknown; why: string }> = [
    { body: undefined, why: "an empty body — a 502 from a proxy, or a 204" },
    { body: null, why: "a literal null body" },
    { body: {}, why: "an object with no error field" },
    { body: { error: "something_new" }, why: "a code this UI has never heard of" },
    { body: { error: 42 }, why: "a non-string error field" },
    { body: { error: null }, why: "an explicitly null error field" },
    { body: "invalid_credentials", why: "the code as a bare string, not in an object" },
    { body: ["invalid_credentials"], why: "an array" },
    { body: { __proto__: { error: "invalid_credentials" } }, why: "an inherited error field" },
  ];

  for (const row of junk) {
    it(`answers unexpected for ${row.why}`, () => {
      expect(errorCodeFrom(row.body)).toBe("unexpected");
    });
  }
});

describe("retryAfterFrom", () => {
  const rows: ReadonlyArray<{ body: unknown; expected: number; why: string }> = [
    { body: { retryAfterSeconds: 42 }, expected: 42, why: "the ordinary case" },
    { body: { retryAfterSeconds: 1 }, expected: 1, why: "the shortest real wait" },
    { body: { retryAfterSeconds: 0.4 }, expected: 1, why: "a fraction rounds up, never to zero" },
    { body: { retryAfterSeconds: 300 }, expected: 300, why: "five minutes passes through" },
    { body: {}, expected: 1, why: "missing — never unlock on a 429" },
    { body: undefined, expected: 1, why: "no body at all" },
    { body: { retryAfterSeconds: 0 }, expected: 1, why: "zero would unlock immediately" },
    { body: { retryAfterSeconds: -5 }, expected: 1, why: "negative" },
    { body: { retryAfterSeconds: "60" }, expected: 1, why: "a string, not a number" },
    { body: { retryAfterSeconds: Number.NaN }, expected: 1, why: "NaN" },
    {
      body: { retryAfterSeconds: Number.POSITIVE_INFINITY },
      expected: 1,
      why: "Infinity — not finite, so not a wait",
    },
    { body: { retryAfterSeconds: 999_999 }, expected: 3600, why: "clamped to an hour" },
  ];

  for (const row of rows) {
    it(`${JSON.stringify(row.body)} → ${String(row.expected)} (${row.why})`, () => {
      expect(retryAfterFrom(row.body)).toBe(row.expected);
    });
  }
});
