import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import type { FastifyBaseLogger, FastifyInstance, LightMyRequestResponse } from "fastify";
import { SignJWT, createLocalJWKSet, decodeJwt, importJWK, jwtVerify, type JWK } from "jose";
import { errors } from "oidc-provider";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { generateSigningKeyFile } from "../tokens/keygen.js";
import { loadKeySet, previousSigningKeyPath } from "../tokens/keys.js";
import { resetTokenServiceForTests } from "../tokens/service.js";
import { DENIAL_DESCRIPTIONS } from "./denials.js";

const ORIGIN = "https://ward.test";
const STRIPPED = "/ward-api";
const ISSUER = `${ORIGIN}${STRIPPED}/oidc`;
const UI = `${ORIGIN}/ward`;
const APP_ORIGIN = "http://localhost:5173";
const REDIRECT_URI = `${APP_ORIGIN}/atrium/auth/ward/callback`;
const POST_LOGOUT_URI = `${APP_ORIGIN}/atrium/`;
const PASSWORD = "correct-horse-battery-staple";

let dir: string;
let app: FastifyInstance;
let db: Database.Database;
let clientKey: JWK;
let otherKey: JWK;
const written: string[] = [];
const write = process.stdout.write;

let mod: {
  buildApp: typeof import("../app.js").buildApp;
  users: typeof import("../db/users.js");
  grants: typeof import("../db/grants.js");
  apps: typeof import("../db/apps.js");
  refresh: typeof import("../db/refresh-tokens.js");
  resolve: typeof import("../grants/resolve.js");
  password: typeof import("../auth/password.js");
  keygen: typeof import("./client-keygen.js");
  superuser: typeof import("../auth/superuser.js");
  connection: typeof import("../db/connection.js");
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-oidc-"));
  process.env["PORT"] = "8799";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "ward.db");
  process.env["WARD_ADMIN_USERNAME"] = "break-glass";
  process.env["WARD_ADMIN_PASSWORD"] = "a-long-random-break-glass-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = ORIGIN;
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = join(dir, "mail");
  process.env["WARD_MAIL_FROM"] = "ward@example.com";
  process.env["WARD_OIDC_ISSUER"] = ISSUER;
  process.env["WARD_UI_URL"] = UI;

  const config = await import("../config.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  mod = {
    buildApp: (await import("../app.js")).buildApp,
    users: await import("../db/users.js"),
    grants: await import("../db/grants.js"),
    apps: await import("../db/apps.js"),
    refresh: await import("../db/refresh-tokens.js"),
    resolve: await import("../grants/resolve.js"),
    password: await import("../auth/password.js"),
    keygen: await import("./client-keygen.js"),
    superuser: await import("../auth/superuser.js"),
    connection: await import("../db/connection.js"),
  };

  db = await mod.connection.getDb();
  const { runMigrations } = await import("../db/migrate.js");
  runMigrations(db);

  // pino writes through process.stdout.write when it was replaced before the logger was made
  process.stdout.write = ((...args: Parameters<typeof write>) => {
    written.push(String(args[0]));
    return write.apply(process.stdout, args);
  }) as typeof write;
  app = await mod.buildApp();
  await app.ready();

  clientKey = (await mod.keygen.generateClientKeyPair()).privateJwk;
  otherKey = (await mod.keygen.generateClientKeyPair()).privateJwk;

  mod.apps.createApp(db, { slug: "atrium", name: "Atrium" });
  mod.apps.createApp(db, { slug: "prm", name: "Public Resource Map" });

  const consoleCookie = await consoleLogin();
  const publicJwk = { ...clientKey };
  delete publicJwk.d;
  const registered = await app.inject({
    method: "PUT",
    url: "/console/apps/atrium/oidc",
    headers: { cookie: `${mod.superuser.CONSOLE_COOKIE_NAME}=${consoleCookie}` },
    payload: {
      redirectUris: [REDIRECT_URI],
      postLogoutRedirectUris: [POST_LOGOUT_URI],
      jwks: publicJwk,
    },
  });
  if (registered.statusCode !== 200) {
    throw new Error(`registering atrium's OIDC client: ${registered.statusCode} ${registered.body}`);
  }
});

afterAll(async () => {
  process.stdout.write = write;
  await app?.close();
  mod?.connection.closeDb();
  await rm(dir, { recursive: true, force: true });
});

interface StoredCookie {
  value: string;
  path: string;
}

interface SecondCopy extends StoredCookie {
  name: string;
  first: boolean;
}

class Browser {
  private readonly jar = new Map<string, StoredCookie>();
  private readonly secondCopies: SecondCopy[] = [];

  async request(method: "GET" | "POST", url: string, form?: Record<string, string>): Promise<LightMyRequestResponse> {
    const target = new URL(url);
    if (target.origin !== ORIGIN) throw new Error(`the browser only talks to Ward here: ${url}`);
    if (!target.pathname.startsWith(`${STRIPPED}/`)) throw new Error(`an API URL: ${url}`);

    const cookie = this.cookiesFor(target.pathname);
    const response = await app.inject({
      method,
      url: `${target.pathname.slice(STRIPPED.length)}${target.search}`,
      headers: {
        ...(cookie === "" ? {} : { cookie }),
        ...(form === undefined ? {} : { "content-type": "application/x-www-form-urlencoded" }),
        "x-forwarded-for": "203.0.113.9",
      },
      payload: form === undefined ? undefined : new URLSearchParams(form).toString(),
    });
    this.store(response);
    return response;
  }

  /** As Ward's sign-in page does. */
  async signIn(username: string, password = PASSWORD): Promise<LightMyRequestResponse> {
    const response = await app.inject({
      method: "POST",
      url: "/refresh/login",
      headers: { cookie: this.cookiesFor(`${STRIPPED}/refresh/login`), "x-forwarded-for": "203.0.113.9" },
      payload: { username, password },
    });
    this.store(response);
    return response;
  }

  cookie(name: string): StoredCookie | undefined {
    return this.jar.get(name);
  }

  forget(name: string): void {
    this.jar.delete(name);
  }

  sendSecondCopy(name: string, value: string, path: string, first: boolean): void {
    this.secondCopies.push({ name, value, path, first });
  }

  private cookiesFor(pathname: string): string {
    const sent = (cookies: (StoredCookie & { name: string })[]) =>
      cookies.filter((stored) => pathMatches(pathname, stored.path)).map((c) => `${c.name}=${c.value}`);
    return [
      ...sent(this.secondCopies.filter((copy) => copy.first)),
      ...sent([...this.jar.entries()].map(([name, stored]) => ({ name, ...stored }))),
      ...sent(this.secondCopies.filter((copy) => !copy.first)),
    ].join("; ");
  }

  private store(response: LightMyRequestResponse): void {
    const raw = response.headers["set-cookie"];
    const headers = raw === undefined ? [] : Array.isArray(raw) ? raw : [String(raw)];
    for (const header of headers) {
      const [pair, ...attributes] = header.split(";").map((part) => part.trim());
      const eq = pair!.indexOf("=");
      const name = pair!.slice(0, eq);
      const value = pair!.slice(eq + 1);
      let path = "/";
      let expired = value === "";
      for (const attribute of attributes) {
        const [key, attributeValue = ""] = attribute.split("=");
        if (key!.toLowerCase() === "path") path = attributeValue;
        if (key!.toLowerCase() === "max-age" && Number(attributeValue) <= 0) expired = true;
        if (key!.toLowerCase() === "expires" && Date.parse(attributeValue) < Date.now()) {
          expired = true;
        }
      }
      if (expired) this.jar.delete(name);
      else this.jar.set(name, { value, path });
    }
  }
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith("/") || requestPath[cookiePath.length] === "/";
}

async function consoleLogin(): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/console/login",
    headers: { "x-forwarded-for": "203.0.113.1" },
    payload: { username: "break-glass", password: "a-long-random-break-glass-password" },
  });
  expect(response.statusCode).toBe(200);
  const header = ([] as string[]).concat(response.headers["set-cookie"] as string | string[]);
  const pair = header.find((value) => value.startsWith(`${mod.superuser.CONSOLE_COOKIE_NAME}=`))!;
  return pair.split(";")[0]!.split("=")[1]!;
}

interface Started {
  url: string;
  verifier: string;
  state: string;
  nonce: string;
}

function startSignIn(overrides: Record<string, string | undefined> = {}): Started {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(8).toString("base64url");
  const nonce = randomBytes(8).toString("base64url");
  const params: Record<string, string | undefined> = {
    client_id: "atrium",
    response_type: "code",
    scope: "openid",
    redirect_uri: REDIRECT_URI,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state,
    nonce,
    ...overrides,
  };
  const query = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  return { url: `${ISSUER}/auth?${query.toString()}`, verifier, state, nonce };
}

async function clientAssertion(
  key: JWK = clientKey,
  claims: { iss?: string; aud?: string; jti?: string; alg?: "EdDSA" | "Ed25519" } = {},
): Promise<string> {
  const iss = claims.iss ?? "atrium";
  return new SignJWT({})
    .setProtectedHeader({ alg: claims.alg ?? "EdDSA", kid: key.kid! })
    .setIssuer(iss)
    .setSubject(iss)
    .setAudience(claims.aud ?? ISSUER)
    .setJti(claims.jti ?? randomUUID())
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(await importJWK(key, "EdDSA"));
}

async function exchange(code: string, verifier: string, assertion?: string): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url: "/oidc/token",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
      client_id: "atrium",
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion ?? (await clientAssertion()),
    }).toString(),
  });
}

function location(response: LightMyRequestResponse): string {
  const value = response.headers.location;
  expect(value, `${response.statusCode} with a Location: ${response.body.slice(0, 300)}`).toBeTypeOf("string");
  return String(value);
}

function ageSessions(): void {
  db.prepare("UPDATE refresh_tokens SET issued_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-60 seconds')").run();
}

async function runFlow(
  browser: Browser,
  started: Started,
  username?: string,
  chooser?: "continue" | "another",
): Promise<{ landed: URL; askedForPassword: boolean; offered?: string | null }> {
  let url = started.url;
  let askedForPassword = false;
  let offered: string | null | undefined;
  for (let hop = 0; hop < 10; hop += 1) {
    const at = new URL(url);
    if (at.origin !== ORIGIN) return { landed: at, askedForPassword, offered };

    if (at.pathname === "/ward/login" && at.searchParams.get("choose") === "1") {
      expect(chooser, "the flow showed the account chooser").toBeDefined();
      const uid = at.searchParams.get("oidc")!;
      const resume = `${ORIGIN}${STRIPPED}/refresh/oidc/${uid}`;
      offered = (await browser.request("GET", `${resume}/client`)).json<{ account: string | null }>().account;
      if (chooser === "continue") {
        url = `${resume}/continue`;
        continue;
      }
      url = `${ORIGIN}/ward/login?oidc=${uid}`;
      continue;
    }

    if (at.pathname === "/ward/login") {
      askedForPassword = true;
      expect(username, "the flow asked for a password").toBeDefined();
      const uid = at.searchParams.get("oidc")!;
      const signedIn = await browser.signIn(username!);
      expect(signedIn.statusCode).toBe(200);
      url = `${ORIGIN}${STRIPPED}/refresh/oidc/${uid}`;
      continue;
    }

    let response = await browser.request("GET", url);
    if (response.statusCode === 200 && /document\.forms\[0\]\.submit/.test(response.body)) {
      const action = /<form method="post" action="([^"]+)"/.exec(response.body)![1]!;
      const fields = Object.fromEntries(
        [...response.body.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"\/>/g)].map((match) => [
          match[1]!,
          match[2]!,
        ]),
      );
      response = await browser.request("POST", action.replaceAll("&amp;", "&"), fields);
    }
    expect([302, 303], `${url} → ${response.statusCode} ${response.body.slice(0, 300)}`).toContain(response.statusCode);
    url = new URL(location(response), url).href;
  }
  throw new Error("the flow did not leave Ward in 10 hops");
}

async function newUser(username: string, roles: string[] = ["admin"]): Promise<string> {
  const user = mod.users.createUser(db, {
    username,
    passwordHash: await mod.password.hashPassword(PASSWORD),
    email: `${username}@example.com`,
  });
  for (const role of roles) {
    mod.grants.grantRole(db, {
      subject: user.subject,
      appSlug: "atrium",
      role,
      grantedBy: "superuser",
    });
  }
  return user.subject;
}

async function wardKeys(): Promise<ReturnType<typeof createLocalJWKSet>> {
  const jwks = await app.inject({ method: "GET", url: "/oidc/jwks" });
  expect(jwks.statusCode).toBe(200);
  return createLocalJWKSet(jwks.json());
}

describe("discovery and keys behind the stripped prefix", () => {
  it("advertises the configured issuer in every URL, whatever the request's own headers say", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/oidc/.well-known/openid-configuration",
      headers: {
        host: "127.0.0.1:8791",
        "x-forwarded-host": "evil.example",
        "x-forwarded-proto": "http",
      },
    });
    expect(response.statusCode).toBe(200);
    const discovery = response.json<Record<string, unknown>>();

    expect(discovery["issuer"]).toBe(ISSUER);
    const urls = Object.entries(discovery).filter(([, value]) => typeof value === "string" && /^https?:/.test(value));
    expect(urls.map(([key]) => key)).toEqual(
      expect.arrayContaining(["authorization_endpoint", "token_endpoint", "jwks_uri", "end_session_endpoint"]),
    );
    for (const [key, value] of urls) {
      if (key === "issuer") continue;
      expect(String(value).startsWith(`${ISSUER}/`), `${key}: ${String(value)}`).toBe(true);
    }

    expect(discovery["response_types_supported"]).toEqual(["code"]);
    expect(discovery["grant_types_supported"]).toEqual(["authorization_code"]);
    expect(discovery["code_challenge_methods_supported"]).toEqual(["S256"]);
    expect(discovery["token_endpoint_auth_methods_supported"]).toEqual(["private_key_jwt"]);
    expect(discovery["id_token_signing_alg_values_supported"]).toEqual(["EdDSA"]);
    expect(discovery["registration_endpoint"]).toBeUndefined();
    expect(discovery["claims_supported"]).not.toContain("email");
  });

  it("publishes Ward's existing signing key, and only its public half", async () => {
    const provider = (await app.inject({ method: "GET", url: "/oidc/jwks" })).json<{
      keys: Record<string, unknown>[];
    }>();
    const ward = (await app.inject({ method: "GET", url: "/.well-known/jwks.json" })).json<{
      keys: Record<string, unknown>[];
    }>();
    expect(provider.keys).toHaveLength(1);
    expect(provider.keys[0]).toMatchObject({ kty: "OKP", crv: "Ed25519", alg: "EdDSA" });
    expect(provider.keys[0]!["kid"]).toBe(ward.keys[0]!["kid"]);
    expect(provider.keys[0]!["x"]).toBe(ward.keys[0]!["x"]);
    expect(provider.keys[0]).not.toHaveProperty("d");
  });
});

describe("sign in with Ward: code + PKCE", () => {
  let subject: string;

  beforeEach(() => {
    db.exec("DELETE FROM refresh_tokens");
  });

  beforeAll(async () => {
    subject = await newUser("alice");
  });

  it("asks for a password, then issues an EdDSA ID token with sub, ward_sid and ward_role", async () => {
    const browser = new Browser();
    const started = startSignIn();

    const { landed, askedForPassword, offered } = await runFlow(browser, started, "alice");
    expect(askedForPassword).toBe(true);
    expect(offered).toBeUndefined();
    expect(`${landed.origin}${landed.pathname}`).toBe(REDIRECT_URI);
    expect(landed.searchParams.get("state")).toBe(started.state);
    expect(landed.searchParams.get("iss")).toBe(ISSUER);

    expect(browser.cookie("ward_refresh")?.path).toBe(`${STRIPPED}/refresh`);
    expect(browser.cookie("_session")?.path).toBe(`${STRIPPED}/oidc`);

    const token = await exchange(landed.searchParams.get("code")!, started.verifier);
    expect(token.statusCode, token.body).toBe(200);
    const idToken = token.json<{ id_token: string }>().id_token;

    const { payload, protectedHeader } = await jwtVerify(idToken, await wardKeys(), {
      algorithms: ["EdDSA"],
      issuer: ISSUER,
      audience: "atrium",
    });
    expect(protectedHeader.alg).toBe("EdDSA");

    const family = mod.refresh.listLiveTokensForSubject(db, subject)[0]!.family_id;
    expect(payload.sub).toBe(subject);
    expect(payload["ward_sid"]).toBe(family);
    expect(payload["ward_role"]).toBe("admin");
    expect(payload["preferred_username"]).toBe("alice");
    expect(payload["nonce"]).toBe(started.nonce);
    expect(payload).not.toHaveProperty("email");
    expect(typeof payload["ward_sid"]).toBe("string");
    expect(typeof payload["ward_role"]).toBe("string");
  });

  it("with a Ward session from before, offers it, and Continue names that session", async () => {
    const browser = new Browser();
    await browser.signIn("alice");
    ageSessions();
    const family = mod.refresh.listLiveTokensForSubject(db, subject)[0]!.family_id;

    const started = startSignIn();
    const { landed, askedForPassword, offered } = await runFlow(browser, started, undefined, "continue");
    expect(askedForPassword).toBe(false);
    expect(offered).toBe("alice");

    const token = await exchange(landed.searchParams.get("code")!, started.verifier);
    expect(token.statusCode, token.body).toBe(200);
    expect(decodeJwt(token.json<{ id_token: string }>().id_token)["ward_sid"]).toBe(family);
  });

  it("signs in whoever Ward says is signed in now, when the browser changes hands", async () => {
    const other = await newUser("alice2");
    const browser = new Browser();
    await runFlow(browser, startSignIn(), "alice");

    await browser.signIn("alice2");
    ageSessions();
    const started = startSignIn();
    const { landed, offered } = await runFlow(browser, started, undefined, "continue");
    expect(offered).toBe("alice2");
    const token = await exchange(landed.searchParams.get("code")!, started.verifier);
    expect(token.statusCode, token.body).toBe(200);
    expect(decodeJwt(token.json<{ id_token: string }>().id_token).sub).toBe(other);
  });

  it("signs in another account from the chooser, through the form", async () => {
    const other = await newUser("alice3");
    const browser = new Browser();
    await browser.signIn("alice");
    ageSessions();

    const started = startSignIn();
    const { landed, askedForPassword, offered } = await runFlow(browser, started, "alice3", "another");
    expect(offered).toBe("alice");
    expect(askedForPassword).toBe(true);
    const token = await exchange(landed.searchParams.get("code")!, started.verifier);
    expect(token.statusCode, token.body).toBe(200);
    expect(decodeJwt(token.json<{ id_token: string }>().id_token).sub).toBe(other);
  });

  it("does not let Continue skip the password prompt=login asks for", async () => {
    const browser = new Browser();
    await browser.signIn("alice");
    ageSessions();
    const started = startSignIn({ prompt: "login" });
    const interaction = location(await browser.request("GET", started.url));
    const client = await browser.request("GET", `${interaction}/client`);
    expect(client.json<{ account: string | null }>().account).toBeNull();

    const skipped = await browser.request("GET", `${interaction}/continue`);
    expect(location(skipped)).toBe(`${UI}/login?oidc=${interaction.split("/").pop()}`);
  });

  it("asks again for prompt=login even with a live session", async () => {
    const browser = new Browser();
    await browser.signIn("alice");
    ageSessions();
    const { askedForPassword } = await runFlow(browser, startSignIn({ prompt: "login" }), "alice");
    expect(askedForPassword).toBe(true);
  });

  it("does not lose the code across a restart", async () => {
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "alice");

    await app.close();
    app = await mod.buildApp();
    await app.ready();

    const token = await exchange(landed.searchParams.get("code")!, started.verifier);
    expect(token.statusCode, token.body).toBe(200);
  });

  it("does not lose an interaction across a restart", async () => {
    const browser = new Browser();
    const started = startSignIn();
    const toInteraction = await browser.request("GET", started.url);
    const interaction = location(toInteraction);
    expect(interaction.startsWith(`${ORIGIN}${STRIPPED}/refresh/oidc/`)).toBe(true);

    await app.close();
    app = await mod.buildApp();
    await app.ready();

    await browser.signIn("alice");
    const { landed } = await runFlow(browser, { ...started, url: interaction }, undefined, "continue");
    const token = await exchange(landed.searchParams.get("code")!, started.verifier);
    expect(token.statusCode, token.body).toBe(200);
  });

  it("refuses a code twice, a wrong verifier and a missing challenge", async () => {
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "alice");
    const code = landed.searchParams.get("code")!;

    const wrong = await exchange(code, randomBytes(32).toString("base64url"));
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ error: "invalid_grant" });

    const noPkce = await runFlow(
      browser,
      startSignIn({ code_challenge: undefined, code_challenge_method: undefined }),
      undefined,
      "continue",
    );
    expect(noPkce.landed.searchParams.get("error")).toBe("invalid_request");

    const second = startSignIn();
    const again = await runFlow(browser, second, undefined, "continue");
    const secondCode = again.landed.searchParams.get("code")!;
    expect((await exchange(secondCode, second.verifier)).statusCode).toBe(200);
    const replay = await exchange(secondCode, second.verifier);
    expect(replay.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("accepts a client assertion named Ed25519, as openid-client 6 signs it", async () => {
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "alice");
    const token = await exchange(
      landed.searchParams.get("code")!,
      started.verifier,
      await clientAssertion(clientKey, { alg: "Ed25519" }),
    );
    expect(token.statusCode, token.body).toBe(200);
  });

  it("will not take an assertion Ward's own check already spent (shared replay markers)", async () => {
    const { verifyClientAssertion } = await import("./client-auth.js");
    const assertion = await clientAssertion();
    expect(await verifyClientAssertion(db, assertion, { audience: ISSUER })).toEqual({
      ok: true,
      clientId: "atrium",
    });

    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "alice");
    const token = await exchange(landed.searchParams.get("code")!, started.verifier, assertion);
    expect(token.statusCode).toBe(401);
    expect(token.json()).toMatchObject({ error: "invalid_client" });

    const next = startSignIn();
    const second = await runFlow(browser, next, undefined, "continue");
    const fresh = await clientAssertion();
    expect((await exchange(second.landed.searchParams.get("code")!, next.verifier, fresh)).statusCode).toBe(200);
    expect(await verifyClientAssertion(db, fresh, { audience: ISSUER })).toEqual({
      ok: false,
      reason: "replayed",
    });
  });

  it("refuses a client assertion signed by another key, for another audience, or used twice", async () => {
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "alice");
    const code = landed.searchParams.get("code")!;

    const forged = await exchange(code, started.verifier, await clientAssertion(otherKey));
    expect(forged.statusCode).toBe(401);
    expect(forged.json()).toMatchObject({ error: "invalid_client" });

    const internal = await exchange(
      code,
      started.verifier,
      await clientAssertion(clientKey, { aud: "http://127.0.0.1:8791/oidc" }),
    );
    expect(internal.json()).toMatchObject({ error: "invalid_client" });

    const assertion = await clientAssertion();
    expect((await exchange(code, started.verifier, assertion)).statusCode).toBe(200);
    const next = startSignIn();
    const second = await runFlow(browser, next, undefined, "continue");
    const replayed = await exchange(second.landed.searchParams.get("code")!, next.verifier, assertion);
    expect(replayed.json()).toMatchObject({ error: "invalid_client" });
  });

  it("issues no token for a code whose Ward session ended before the exchange", async () => {
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "alice");

    const logout = await app.inject({
      method: "POST",
      url: "/logout",
      headers: { cookie: `ward_refresh=${browser.cookie("ward_refresh")!.value}` },
    });
    expect(logout.statusCode).toBe(204);

    const token = await exchange(landed.searchParams.get("code")!, started.verifier);
    expect(token.json()).toMatchObject({ error: "invalid_grant" });
  });
});

describe("a sign-in that is over", () => {
  const answerOf = (response: LightMyRequestResponse) => ({
    status: response.statusCode,
    title: /<h1>([^<]*)<\/h1>/.exec(response.body)?.[1],
  });
  const EXPIRED = { status: 400, title: "This sign-in has expired" };

  it("says so to a browser without the sign-in's cookie", async () => {
    const interaction = location(await new Browser().request("GET", startSignIn().url));
    expect(answerOf(await new Browser().request("GET", interaction))).toEqual(EXPIRED);
  });

  it("says so once the sign-in has finished, even with its cookie", async () => {
    const browser = new Browser();
    const started = startSignIn();
    const interaction = location(await browser.request("GET", started.url));
    const uid = interaction.split("/").pop()!;
    const cookies = ["_interaction", "_interaction.sig"].map((name) => ({ name, ...browser.cookie(name)! }));
    await newUser("finisher");
    await runFlow(browser, { ...started, url: interaction }, "finisher");
    for (const { name, value, path } of cookies) browser.sendSecondCopy(name, value, path, true);
    expect(cookies.map((cookie) => cookie.path).join()).toContain(uid);
    expect(answerOf(await browser.request("GET", interaction))).toEqual(EXPIRED);
  });
});

describe("access_denied", () => {
  it("for an account with no grant for the client's app", async () => {
    await newUser("bob", []);
    mod.grants.grantRole(db, {
      subject: mod.users.findUserByUsername(db, "bob")!.subject,
      appSlug: "prm",
      role: "user",
      grantedBy: "superuser",
    });
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "bob");
    expect(`${landed.origin}${landed.pathname}`).toBe(REDIRECT_URI);
    expect(landed.searchParams.get("error")).toBe("access_denied");
    expect(landed.searchParams.get("state")).toBe(started.state);
    expect(landed.searchParams.get("error_description")).toBe(DENIAL_DESCRIPTIONS.no_grant);
    expect(landed.searchParams.get("code")).toBeNull();
  });

  it("for a disabled account, even with its Ward session still live", async () => {
    const subject = await newUser("carol");
    const browser = new Browser();
    await browser.signIn("carol");
    ageSessions();
    mod.users.setDisabled(db, subject, true);

    const { landed, offered } = await runFlow(browser, startSignIn(), undefined, "continue");
    expect(offered).toBe("carol");
    expect(landed.searchParams.get("error")).toBe("access_denied");
    expect(landed.searchParams.get("error_description")).toBe(DENIAL_DESCRIPTIONS.account_disabled);
  });

  it("for an account with no grant, after Continue on the chooser", async () => {
    await newUser("bea", []);
    const browser = new Browser();
    await browser.signIn("bea");
    ageSessions();
    const { landed, offered } = await runFlow(browser, startSignIn(), undefined, "continue");
    expect(offered).toBe("bea");
    expect(landed.searchParams.get("error")).toBe("access_denied");
  });

  it("when the person cancels at Ward's login page", async () => {
    const browser = new Browser();
    const started = startSignIn();
    const interaction = location(await browser.request("GET", started.url));
    const toLogin = await browser.request("GET", interaction);
    expect(location(toLogin).startsWith(`${UI}/login?oidc=`)).toBe(true);

    const client = await browser.request("GET", `${interaction}/client`);
    expect(client.json()).toEqual({ clientId: "atrium", name: "Atrium", account: null });

    const { landed } = await runFlow(browser, { ...started, url: `${interaction}/abort` });
    expect(landed.searchParams.get("error")).toBe("access_denied");
    expect(landed.searchParams.get("error_description")).toBe("the person cancelled the sign-in");
    expect(landed.searchParams.get("error_description")).toBe(DENIAL_DESCRIPTIONS.cancelled);
  });

  it("gives a cancel a description no refusal shares", () => {
    const { cancelled, ...refusals } = DENIAL_DESCRIPTIONS;
    expect(Object.values(refusals)).not.toContain(cancelled);
  });

  describe("a cancel's row", () => {
    const cancelRows = () =>
      db
        .prepare<[], { actor_kind: string; actor_subject: string | null; actor_label: string; detail: string }>(
          "SELECT actor_kind, actor_subject, actor_label, detail FROM audit_log WHERE action = 'oidc.denied' ORDER BY id",
        )
        .all()
        .filter((row) => JSON.parse(row.detail).reason === "cancelled");

    async function cancel(browser: Browser): Promise<void> {
      const started = startSignIn();
      const interaction = location(await browser.request("GET", started.url));
      await browser.request("GET", interaction);
      const { landed } = await runFlow(browser, { ...started, url: `${interaction}/abort` });
      expect(landed.searchParams.get("error")).toBe("access_denied");
    }

    beforeEach(async () => {
      (await import("../audit.js")).resetRepeatedAuditForTests();
      db.exec("DELETE FROM audit_log WHERE action = 'oidc.denied'");
    });

    it("is one per window for signed-out cancels, however many there are", async () => {
      for (let i = 0; i < 4; i += 1) await cancel(new Browser());

      const rows = cancelRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actor_kind: "system", actor_subject: null, actor_label: "ward" });
      expect(JSON.parse(rows[0]!.detail)).toEqual({ reason: "cancelled" });
    });

    it("is written every time, naming the account, when a Ward session cancels", async () => {
      const subject = await newUser("quinn");
      const browser = new Browser();
      await browser.signIn("quinn");
      ageSessions();

      await cancel(browser);
      await cancel(browser);

      const rows = cancelRows();
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row).toMatchObject({ actor_kind: "account", actor_subject: subject, actor_label: "quinn" });
        expect(JSON.parse(row.detail)).toMatchObject({ reason: "cancelled", family: expect.any(String) });
      }
    });
  });

  it("never redirects to an unregistered redirect URI or for an unknown client", async () => {
    const browser = new Browser();
    for (const overrides of [
      { redirect_uri: "https://evil.example/callback" },
      { redirect_uri: `${REDIRECT_URI}/extra` },
      { client_id: "prm" },
      { client_id: "nope" },
    ]) {
      const response = await browser.request("GET", startSignIn(overrides).url);
      expect(response.statusCode, JSON.stringify(overrides)).toBe(400);
      expect(response.headers.location, JSON.stringify(overrides)).toBeUndefined();
    }
  });
});

describe("a browser sending two ward_refresh values", () => {
  beforeEach(() => {
    db.exec("DELETE FROM refresh_tokens");
  });

  it("gets the form, never the chooser, and no code, whichever comes first", async () => {
    await newUser("gwen");
    await newUser("hugo");

    for (const otherFirst of [true, false]) {
      const elsewhere = new Browser();
      expect((await elsewhere.signIn("hugo")).statusCode).toBe(200);
      const browser = new Browser();
      expect((await browser.signIn("gwen")).statusCode).toBe(200);
      ageSessions();
      browser.sendSecondCopy(
        "ward_refresh",
        elsewhere.cookie("ward_refresh")!.value,
        `${STRIPPED}/refresh`,
        otherFirst,
      );

      const interaction = location(await browser.request("GET", startSignIn().url));
      const form = `${UI}/login?oidc=${interaction.split("/").pop()}`;
      const step = `other copy first: ${otherFirst}`;

      expect(location(await browser.request("GET", interaction)), step).toBe(form);
      const client = await browser.request("GET", `${interaction}/client`);
      expect(client.json<{ account: string | null }>().account, step).toBeNull();
      expect(location(await browser.request("GET", `${interaction}/continue`)), step).toBe(form);

      expect((await browser.signIn("gwen")).statusCode).toBe(200);
      expect(location(await browser.request("GET", interaction)), step).toBe(form);
      expect(location(await browser.request("GET", `${interaction}/continue`)), step).toBe(form);
    }
  });

  it("still offers the chooser with Ward's one cookie", async () => {
    await newUser("ines");
    const browser = new Browser();
    await browser.signIn("ines");
    ageSessions();
    const interaction = location(await browser.request("GET", startSignIn().url));
    expect(location(await browser.request("GET", interaction))).toBe(
      `${UI}/login?oidc=${interaction.split("/").pop()}&choose=1`,
    );
  });
});

describe("a second sign-in, after an app was opened through the first one", () => {
  it("ends the session the app asks about, from this browser and from no other", async () => {
    const subject = await newUser("kim");
    await newUser("leo");
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "kim");
    const idToken = (await exchange(landed.searchParams.get("code")!, started.verifier)).json<{
      id_token: string;
    }>().id_token;
    const family = String(decodeJwt(idToken)["ward_sid"]);

    expect((await new Browser().signIn("kim")).statusCode).toBe(200);
    expect(mod.resolve.hasLiveFamily(db, family, subject)).toBe(true);

    expect((await browser.signIn("leo")).statusCode).toBe(200);
    expect(mod.resolve.hasLiveFamily(db, family, subject)).toBe(false);
  });
});

describe("RP-initiated logout", () => {
  it("ends the Ward session named by the ID token, and returns to the registered URI", async () => {
    const subject = await newUser("dave");
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "dave");
    const idToken = (await exchange(landed.searchParams.get("code")!, started.verifier)).json<{
      id_token: string;
    }>().id_token;
    const family = String(decodeJwt(idToken)["ward_sid"]);
    expect(mod.resolve.hasLiveFamily(db, family, subject)).toBe(true);

    const end = await browser.request(
      "GET",
      `${ISSUER}/session/end?${new URLSearchParams({
        id_token_hint: idToken,
        post_logout_redirect_uri: POST_LOGOUT_URI,
        state: "bye",
      }).toString()}`,
    );
    expect(end.statusCode, end.body).toBe(200);
    expect(mod.resolve.hasLiveFamily(db, family, subject)).toBe(false);

    const xsrf = /name="xsrf" value="([^"]+)"/.exec(end.body)![1]!;
    const action = /action="([^"]+)"/.exec(end.body)![1]!;
    expect(action.startsWith(`${ISSUER}/`)).toBe(true);
    const confirmed = await browser.request("POST", action, { xsrf, logout: "yes" });
    expect(confirmed.statusCode).toBe(303);
    expect(location(confirmed)).toBe(`${POST_LOGOUT_URI}?state=bye`);
  });

  it("still ends the Ward session long after the provider's own session is gone", async () => {
    const subject = await newUser("dana");
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "dana");
    const idToken = (await exchange(landed.searchParams.get("code")!, started.verifier)).json<{
      id_token: string;
    }>().id_token;
    const family = String(decodeJwt(idToken)["ward_sid"]);

    browser.forget("_session");
    browser.forget("_session.sig");

    const end = await browser.request(
      "GET",
      `${ISSUER}/session/end?${new URLSearchParams({
        id_token_hint: idToken,
        post_logout_redirect_uri: POST_LOGOUT_URI,
        state: "later",
      }).toString()}`,
    );
    expect(end.statusCode, end.body).toBe(200);
    expect(mod.resolve.hasLiveFamily(db, family, subject)).toBe(false);

    const xsrf = /name="xsrf" value="([^"]+)"/.exec(end.body)![1]!;
    const action = /action="([^"]+)"/.exec(end.body)![1]!;
    const confirmed = await browser.request("POST", action, { xsrf, logout: "yes" });
    expect(location(confirmed)).toBe(`${POST_LOGOUT_URI}?state=later`);
  });

  it("ends the Ward session for an ID token the old key signed, while that key is in its slot", async () => {
    const subject = await newUser("gil");
    const browser = new Browser();
    const started = startSignIn();
    const { landed } = await runFlow(browser, started, "gil");
    const idToken = (await exchange(landed.searchParams.get("code")!, started.verifier)).json<{
      id_token: string;
    }>().id_token;
    const family = String(decodeJwt(idToken)["ward_sid"]);

    const keyPath = process.env["WARD_SIGNING_KEY_PATH"]!;
    const before = app;
    await rename(keyPath, previousSigningKeyPath(keyPath));
    try {
      await generateSigningKeyFile(keyPath);
      resetTokenServiceForTests();
      app = await mod.buildApp();
      await app.ready();

      const end = await browser.request(
        "GET",
        `${ISSUER}/session/end?${new URLSearchParams({
          id_token_hint: idToken,
          post_logout_redirect_uri: POST_LOGOUT_URI,
        }).toString()}`,
      );
      expect(end.statusCode, end.body).toBe(200);
      expect(mod.resolve.hasLiveFamily(db, family, subject)).toBe(false);
    } finally {
      if (app !== before) await app.close();
      app = before;
      await rename(previousSigningKeyPath(keyPath), keyPath);
      resetTokenServiceForTests();
    }
  });

  it("ends nothing for an ID token whose session belongs to another person", async () => {
    const owner = await newUser("hal");
    const other = await newUser("ivy");
    const browser = new Browser();
    await browser.signIn("hal");
    const family = mod.refresh.listLiveTokensForSubject(db, owner)[0]!.family_id;
    const { privateKey, kid } = (await loadKeySet(process.env["WARD_SIGNING_KEY_PATH"]!)).current;
    const idToken = await new SignJWT({ ward_sid: family })
      .setProtectedHeader({ alg: "EdDSA", kid })
      .setIssuer(ISSUER)
      .setSubject(other)
      .setAudience("atrium")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const end = await browser.request(
      "GET",
      `${ISSUER}/session/end?${new URLSearchParams({ id_token_hint: idToken }).toString()}`,
    );
    expect(end.statusCode, end.body).toBe(200);
    expect(mod.resolve.hasLiveFamily(db, family, owner)).toBe(true);
  });

  it("revokes nothing without an id_token_hint", async () => {
    const subject = await newUser("erin");
    const browser = new Browser();
    await browser.signIn("erin");
    const family = mod.refresh.listLiveTokensForSubject(db, subject)[0]!.family_id;

    const end = await browser.request("GET", `${ISSUER}/session/end?client_id=atrium`);
    expect(end.statusCode).toBe(200);
    expect(mod.resolve.hasLiveFamily(db, family, subject)).toBe(true);
  });
});

describe("the cookie surface the four apps use is unchanged", () => {
  it("still signs in, reads /session, refreshes and logs out", async () => {
    await newUser("frank");
    const browser = new Browser();
    const login = await browser.signIn("frank");
    expect(login.statusCode).toBe(200);
    const access = /ward_session=([^;]+)/.exec(String(login.headers["set-cookie"]))![1]!;

    const session = await app.inject({
      method: "GET",
      url: "/session",
      headers: { cookie: `ward_session=${access}` },
    });
    expect(session.json()).toMatchObject({ active: true });

    const refreshed = await app.inject({
      method: "POST",
      url: "/refresh",
      headers: {
        cookie: `ward_refresh=${browser.cookie("ward_refresh")!.value}`,
        "x-forwarded-for": "203.0.113.9",
      },
      payload: {},
    });
    expect(refreshed.statusCode).toBe(200);
  });
});

describe("a sign-in that fails inside the provider is in the log", () => {
  interface Line {
    level: number;
    event?: string;
    client?: string;
    error?: string;
    error_description?: string;
    error_detail?: string;
    err?: { message: string };
  }
  const INFO = 30;
  const WARN = 40;
  const ERROR = 50;

  const lines = (): Line[] =>
    written
      .join("")
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as Line)
      .filter((line) => line.event !== undefined);

  beforeEach(() => {
    written.length = 0;
  });

  it("names the app and the reason when its client key is wrong", async () => {
    const response = await exchange("a-code", "v".repeat(43), await clientAssertion(otherKey));
    expect(response.statusCode).toBe(401);
    expect(lines()).toMatchObject([{ level: WARN, event: "grant.error", client: "atrium", error: "invalid_client" }]);
    expect(lines()[0]!.error_detail).toBe("no applicable key found in the JSON Web Key Set");
  });

  it("names the app and the reason when the return address is not on its list", async () => {
    const response = await new Browser().request("GET", startSignIn({ redirect_uri: `${APP_ORIGIN}/elsewhere` }).url);
    expect(response.statusCode).toBe(400);
    expect(lines()).toMatchObject([
      { level: WARN, event: "authorization.error", client: "atrium", error: "invalid_redirect_uri" },
    ]);
  });

  it("logs a database error with its message", async () => {
    db.exec("ALTER TABLE oidc_payloads RENAME TO oidc_payloads_away");
    try {
      const response = await new Browser().request("GET", startSignIn().url);
      expect(response.statusCode).toBe(500);
    } finally {
      db.exec("ALTER TABLE oidc_payloads_away RENAME TO oidc_payloads");
    }
    expect(lines()).toMatchObject([{ level: ERROR, event: "server_error", client: "atrium" }]);
    expect(lines()[0]!.err?.message).toContain("oidc_payloads");
  });

  it("answers a server error, not an expired sign-in, when the sign-in cannot be read", async () => {
    const browser = new Browser();
    const interaction = location(await browser.request("GET", startSignIn().url));
    db.exec("ALTER TABLE oidc_payloads RENAME TO oidc_payloads_away");
    try {
      const response = await browser.request("GET", `${interaction}/client`);
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: "internal" });
    } finally {
      db.exec("ALTER TABLE oidc_payloads_away RENAME TO oidc_payloads");
    }
    expect(written.join("")).toContain("no such table: oidc_payloads");
  });

  it.each(["", "/continue", "/abort"])(
    "answers a person who opens the sign-in%s with a page when it cannot be read",
    async (path) => {
      const browser = new Browser();
      const interaction = location(await browser.request("GET", startSignIn().url));
      db.exec("ALTER TABLE oidc_payloads RENAME TO oidc_payloads_away");
      try {
        const response = await browser.request("GET", `${interaction}${path}`);
        expect(response.statusCode).toBe(500);
        expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
        expect(response.body).toContain("Go back to the app and start again.");
        expect(response.body).not.toContain("oidc_payloads");
      } finally {
        db.exec("ALTER TABLE oidc_payloads_away RENAME TO oidc_payloads");
      }
      expect(written.join("")).toContain("no such table: oidc_payloads");
    },
  );

  it("shows and logs only the first 200 characters of a refusal's description", async () => {
    const { createWardProvider } = await import("./provider.js");
    const { oidcLayout } = await import("./layout.js");
    const logged: { error_description?: string }[] = [];
    const log = { info: () => {}, warn: (line: object) => logged.push(line), error: () => {} };
    const provider = createWardProvider({
      db,
      layout: oidcLayout(ISSUER, UI),
      keySet: await loadKeySet(process.env["WARD_SIGNING_KEY_PATH"]!),
      log: log as unknown as FastifyBaseLogger,
    });
    provider.Client.find = () => Promise.reject(new errors.InvalidRequest("x".repeat(500)));
    const handle = provider.callback();
    const server = createServer((req, res) => {
      void handle(req, res);
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/auth?client_id=a`, { headers: { accept: "text/html" } });
      const page = await response.text();
      expect(page).toContain(`: ${"x".repeat(200)}</p>`);
      expect(logged.map((line) => line.error_description)).toEqual(["x".repeat(200)]);
    } finally {
      server.close();
    }
  });

  it("notes a sign-in the person cancels as a normal answer", async () => {
    const browser = new Browser();
    const interaction = location(await browser.request("GET", startSignIn().url));
    await runFlow(browser, { ...startSignIn(), url: `${interaction}/abort` });
    expect(lines()).toMatchObject([
      { level: INFO, event: "authorization.error", client: "atrium", error: "access_denied" },
    ]);
  });

  it("cuts a client id it does not know to 64 characters", async () => {
    await new Browser().request("GET", startSignIn({ client_id: "x".repeat(200) }).url);
    expect(lines().map((line) => line.client)).toEqual(["x".repeat(64)]);
  });

  it("holds no code, verifier or assertion", async () => {
    const code = "made-up-code-6f1d0c";
    const verifier = `made-up-verifier-${"q".repeat(40)}`;
    const assertion = "made-up-header.made-up-claims.made-up-signature";
    await exchange(code, verifier, assertion);
    const real = await clientAssertion();
    await exchange(code, verifier, real);

    expect(lines().map((line) => line.error)).toEqual(["invalid_request", "invalid_grant"]);
    const log = written.join("");
    for (const secret of [code, verifier, assertion, real]) expect(log).not.toContain(secret);
  });
});
