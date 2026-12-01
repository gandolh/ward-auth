import type { FastifyInstance } from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let dir: string;
let app: FastifyInstance;

const SECRET_MESSAGE = "/srv/ward/secrets/signing-key.pem is unreadable";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-app-"));

  process.env["PORT"] = "8797";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "unused.db");
  process.env["WARD_ADMIN_USERNAME"] = "test-superuser";
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = "https://ward.test";
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = "api/mail-outbox";
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";

  const config = await import("./config.js");
  const { generateSigningKeyFile } = await import("./tokens/keygen.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  const { buildApp } = await import("./app.js");
  app = await buildApp();

  app.get("/test-only-throws", async () => {
    throw new Error(SECRET_MESSAGE);
  });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
});

describe("the error handler", () => {
  it("answers a fixed generic body and never the thrown message", async () => {
    const response = await app.inject({ method: "GET", url: "/test-only-throws" });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: "internal" });

    expect(response.body).not.toContain(SECRET_MESSAGE);
    expect(response.body).not.toContain("signing-key");
    expect(response.body).not.toContain(dir);
  });

  it("does not flatten Fastify's own client errors", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/login",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "username=alice&password=nope",
    });

    expect(response.statusCode).toBe(415);
    expect(response.json()).not.toEqual({ error: "internal" });
    expect(response.json<{ message: string }>().message).toContain("Unsupported Media Type");
  });

  it("leaves a route's own deliberate 4xx exactly as the route wrote it", async () => {
    const response = await app.inject({ method: "POST", url: "/login", payload: {} });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "invalid_request" });
  });

  it("still serves the routes it wraps", async () => {
    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);

    const jwks = await app.inject({ method: "GET", url: "/.well-known/jwks.json" });
    expect(jwks.statusCode).toBe(200);
    expect(jwks.json<{ keys: unknown[] }>().keys.length).toBeGreaterThan(0);
  });
});

describe("the routes buildApp wires in", () => {
  it("registers every path, including the ones added to close the UI gaps", () => {
    for (const route of [
      { method: "POST" as const, url: "/login" },
      { method: "POST" as const, url: "/refresh" },
      { method: "POST" as const, url: "/logout" },
      { method: "GET" as const, url: "/session" },
      { method: "POST" as const, url: "/notify" },
      { method: "POST" as const, url: "/console/login" },
      { method: "GET" as const, url: "/console/apps" },
      { method: "GET" as const, url: "/console/grants" },
      { method: "GET" as const, url: "/console/accounts" },
      { method: "GET" as const, url: "/console/audit" },
      { method: "GET" as const, url: "/console/accounts/:subject/sessions" },
      { method: "DELETE" as const, url: "/console/accounts/:subject/sessions/:familyId" },
      { method: "POST" as const, url: "/console/accounts/:subject/sessions/revoke" },
      { method: "GET" as const, url: "/account" },
      { method: "POST" as const, url: "/account/password" },
      { method: "POST" as const, url: "/account/sessions/revoke-others" },
      { method: "GET" as const, url: "/apps" },
      { method: "POST" as const, url: "/register" },
    ]) {
      expect(app.hasRoute(route), `${route.method} ${route.url}`).toBe(true);
    }
  });

  it("no longer registers the retired shared-cookie contract's routes", async () => {
    for (const route of [
      { method: "POST" as const, url: "/introspect" },
      { method: "GET" as const, url: "/console/apps/:slug/keys" },
      { method: "POST" as const, url: "/console/apps/:slug/keys" },
      { method: "POST" as const, url: "/console/app-keys/:id/revoke" },
    ]) {
      expect(app.hasRoute(route), `${route.method} ${route.url}`).toBe(false);
    }
    const response = await app.inject({ method: "POST", url: "/introspect", payload: {} });
    expect(response.statusCode).toBe(404);
  });

  it("keeps the new console routes behind the superuser gate", async () => {
    for (const init of [
      { method: "GET" as const, url: "/console/audit" },
      { method: "GET" as const, url: "/console/accounts/deadbeef/sessions" },
      { method: "DELETE" as const, url: "/console/accounts/deadbeef/sessions/abc" },
      { method: "POST" as const, url: "/console/accounts/deadbeef/sessions/revoke" },
    ]) {
      const response = await app.inject(init);
      expect(response.statusCode, init.url).toBe(401);
      expect(response.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("closes the self-service routes to an anonymous caller", async () => {
    for (const init of [
      { method: "GET" as const, url: "/account" },
      { method: "POST" as const, url: "/account/password" },
      { method: "POST" as const, url: "/account/sessions/revoke-others" },
    ]) {
      const response = await app.inject(init);
      expect(response.statusCode, init.url).toBe(401);
      expect(response.json()).toEqual({ error: "unauthorized" });
    }
  });
});

describe("the server options", () => {
  it("takes the process's keep-alive from server.ts and leaves connectionTimeout at Fastify's 0", async () => {
    const { buildApp } = await import("./app.js");
    const built = await buildApp({ server: { keepAliveTimeout: 125_000 } });
    try {
      expect(built.initialConfig.keepAliveTimeout).toBe(125_000);
      expect(built.initialConfig.connectionTimeout).toBe(0);
    } finally {
      await built.close();
    }
  });
});
