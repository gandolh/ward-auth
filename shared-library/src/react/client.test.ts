import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import { configureAuth, createAuthClient, readWardResult, type AuthClient } from "./client.js";
import {
  useChangePassword,
  useLogin,
  useLogout,
  useRegister,
  useSession,
  useSetLocalPassword,
  useWardLink,
  useWardSignIn,
  useWardSignOut,
  useWardUnlink,
} from "./hooks.js";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const alice = { id: "u1", username: "alice", role: "admin", hasPassword: true };
const session = { origin: "local", expiresAt: 1 };
const noWard = { enabled: false, linked: false };

describe("createAuthClient", () => {
  it("starts loading, then reports signed out from a 200 with no user", async () => {
    const fetch = vi.fn(async () => json(200, { user: null, session: null }));
    const client = createAuthClient({ basePath: "/demo/api/auth/", fetch });

    expect(client.getState()).toEqual({ status: "loading" });
    await client.refresh();
    expect(client.getState()).toEqual({ status: "signed_out", ward: noWard });
    expect(fetch).toHaveBeenCalledWith(
      "/demo/api/auth/session",
      expect.objectContaining({ method: "GET", credentials: "same-origin" }),
    );
  });

  it("carries a refusal reason through to the state", async () => {
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => json(200, { user: null, session: null, reason: "ward_unavailable" }),
    });
    await client.refresh();
    expect(client.getState()).toEqual({
      status: "signed_out",
      reason: "ward_unavailable",
      ward: noWard,
    });
  });

  it("collapses concurrent refreshes into one request, and loads once on demand", async () => {
    const fetch = vi.fn(async () => json(200, { user: alice, session }));
    const client = createAuthClient({ basePath: "/a", fetch });

    client.ensureLoaded();
    client.ensureLoaded();
    await Promise.all([client.refresh(), client.refresh()]);
    expect(fetch).toHaveBeenCalledTimes(1);

    client.ensureLoaded();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("signs in: posts JSON, and every subscriber sees the new state", async () => {
    const fetch = vi.fn(async () => json(200, { user: alice, session }));
    const client = createAuthClient({ basePath: "/a", fetch });
    const listener = vi.fn();
    client.subscribe(listener);

    expect(await client.login("alice", "correct horse")).toEqual({ ok: true });
    expect(client.getState()).toEqual({ status: "signed_in", user: alice, session, ward: noWard });
    expect(listener).toHaveBeenCalled();

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/a/login");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual({
      username: "alice",
      password: "correct horse",
    });
  });

  it("exposes the server's error code and the lockout's retry-after", async () => {
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => json(429, { error: "too_many_attempts", retryAfterSeconds: 900 }),
    });
    expect(await client.login("alice", "x")).toEqual({
      ok: false,
      error: { code: "too_many_attempts", status: 429, retryAfterSeconds: 900 },
    });
  });

  it("reports a network failure as its own code", async () => {
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(await client.login("alice", "x")).toEqual({ ok: false, error: { code: "network" } });
    await client.refresh();
    expect(client.getState()).toEqual({ status: "error", error: { code: "network" } });
  });

  it("logs out with no body, which Fastify would refuse as empty JSON", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    const client = createAuthClient({ basePath: "/a", fetch });

    expect(await client.logout()).toEqual({ ok: true });
    expect(client.getState()).toEqual({ status: "signed_out", ward: noWard });
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBeUndefined();
    expect((init.headers as Record<string, string>)["content-type"]).toBeUndefined();
  });

  it("marks the state signed out when a password change finds the session gone", async () => {
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => json(401, { error: "unauthorized" }),
    });
    expect(await client.changePassword("a", "b")).toMatchObject({
      ok: false,
      error: { code: "unauthorized" },
    });
    expect(client.getState()).toEqual({ status: "signed_out", ward: noWard });
  });

  it("renames, taking the new name from the answer without asking again", async () => {
    const fetch = vi.fn(async () => json(200, { user: { ...alice, username: "Alicia" }, session, ward: noWard }));
    const client = createAuthClient({ basePath: "/a", fetch });
    expect(await client.renameUser("Alicia")).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]).toMatchObject([
      "/a/username",
      { method: "POST", body: JSON.stringify({ username: "Alicia" }) },
    ]);
    expect(client.getState()).toMatchObject({
      status: "signed_in",
      user: { username: "Alicia" },
    });
  });

  it("passes a rename's refusal through, and signs out on unauthorized", async () => {
    const taken = createAuthClient({
      basePath: "/a",
      fetch: async () => json(409, { error: "username_taken" }),
    });
    expect(await taken.renameUser("bob")).toEqual({
      ok: false,
      error: { code: "username_taken", status: 409 },
    });

    const gone = createAuthClient({
      basePath: "/a",
      fetch: async () => json(401, { error: "unauthorized" }),
    });
    expect(await gone.renameUser("bob")).toMatchObject({ ok: false });
    expect(gone.getState()).toEqual({ status: "signed_out", ward: noWard });
  });

  it("registers, and signs the new user in", async () => {
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => json(201, { user: alice, session }),
    });
    expect(await client.register("alice", "long enough")).toEqual({ ok: true });
    expect(client.getState()).toMatchObject({ status: "signed_in" });
  });
});

describe("a 200 that is not the JSON it should be", () => {
  const unknown = { code: "unknown", status: 200 };
  const page = async (): Promise<Response> =>
    new Response("<!doctype html><title>Back soon</title>", {
      status: 200,
      headers: { "content-type": "text/html" },
    });

  it.each([
    { what: "an HTML page", fetch: page },
    { what: "JSON that is not an object", fetch: async () => json(200, null) },
  ])("leaves loading for an error when the session read gets $what", async ({ fetch }) => {
    const client = createAuthClient({ basePath: "/a", fetch });
    await client.refresh();
    expect(client.getState()).toEqual({ status: "error", error: unknown });
  });

  it.each([
    { call: "login", act: (client: AuthClient) => client.login("alice", "correct horse") },
    { call: "startWardSignIn", act: (client: AuthClient) => client.startWardSignIn() },
    { call: "renameUser", act: (client: AuthClient) => client.renameUser("Alicia") },
    { call: "unlinkWard", act: (client: AuthClient) => client.unlinkWard("correct horse") },
    { call: "signOutOfWard", act: (client: AuthClient) => client.signOutOfWard() },
  ])("gives $call its error, goes nowhere and keeps the state", async ({ act }) => {
    const navigate = vi.fn();
    const client = createAuthClient({ basePath: "/a", fetch: page, navigate });
    const before = client.getState();

    expect(await act(client)).toEqual({ ok: false, error: unknown });
    expect(navigate).not.toHaveBeenCalled();
    expect(client.getState()).toEqual(before);
  });
});

describe("Sign in with Ward, in the browser", () => {
  const wardOn = { enabled: true, linked: false };

  it("asks the server for Ward's URL and navigates there", async () => {
    const navigate = vi.fn();
    const fetch = vi.fn(async () => json(200, { url: "https://example.com/ward-api/oidc/auth?x=1" }));
    const client = createAuthClient({ basePath: "/a", fetch, navigate });

    expect(await client.startWardSignIn({ returnTo: "/myapp/items/7" })).toEqual({ ok: true });
    expect(navigate).toHaveBeenCalledWith("https://example.com/ward-api/oidc/auth?x=1");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/a/ward/start");
    expect(JSON.parse(String(init.body))).toEqual({ returnTo: "/myapp/items/7" });
  });

  it("stays on the page with the error when Ward is unreachable", async () => {
    const navigate = vi.fn();
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => json(503, { error: "ward_unavailable" }),
      navigate,
    });
    expect(await client.startWardSignIn()).toEqual({
      ok: false,
      error: { code: "ward_unavailable", status: 503 },
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("reads ?ward_error= and ?ward= once, and takes them out of the address bar", () => {
    const replace = vi.fn();
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => json(200, {}),
      location: {
        href: "https://example.com/myapp/login?next=%2Fx&ward_error=access_denied",
        replace,
      },
    });
    expect(client.getWardResult()).toEqual({ error: { code: "access_denied" } });
    expect(replace).toHaveBeenCalledWith("https://example.com/myapp/login?next=%2Fx");
    client.clearWardResult();
    expect(client.getWardResult()).toEqual({});

    expect(readWardResult("https://example.com/myapp/settings?ward=linked").result).toEqual({
      result: "linked",
    });
    expect(readWardResult("https://example.com/myapp/").cleaned).toBeUndefined();
    expect(readWardResult("https://example.com/?ward_error=%3Cscript%3E").result).toEqual({});
  });

  it("reads ?ward_return_to= beside ?ward_error=, and keeps it when the error is dismissed", () => {
    const replace = vi.fn();
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => json(200, {}),
      location: {
        href: "https://example.com/myapp/login?next=%2Fx&ward_error=access_denied&ward_return_to=%2Fmyapp%2Flogin%3Fnext%3D%252Fplan",
        replace,
      },
    });
    expect(client.getWardResult()).toEqual({
      error: { code: "access_denied" },
      returnTo: "/myapp/login?next=%2Fplan",
    });
    expect(replace).toHaveBeenCalledWith("https://example.com/myapp/login?next=%2Fx");

    const listener = vi.fn();
    client.subscribe(listener);
    client.clearWardResult();
    expect(client.getWardResult()).toEqual({ returnTo: "/myapp/login?next=%2Fplan" });
    expect(listener).toHaveBeenCalledTimes(1);
    client.clearWardResult();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("drops a ward_return_to that leaves the origin or comes without an error, and strips it anyway", () => {
    for (const unsafe of ["//evil.example", "/\\evil", "https://evil.example/", "evil", "/a\nb"]) {
      const href = `https://example.com/myapp/login?ward_error=access_denied&ward_return_to=${encodeURIComponent(unsafe)}`;
      expect(readWardResult(href), unsafe).toEqual({
        result: { error: { code: "access_denied" } },
        cleaned: "https://example.com/myapp/login",
      });
    }
    expect(readWardResult("https://example.com/myapp/login?ward_return_to=%2Fmyapp%2F")).toEqual({
      result: {},
      cleaned: "https://example.com/myapp/login",
    });
    expect(readWardResult("https://example.com/?ward_error=%3Cscript%3E&ward_return_to=%2Fmyapp%2F").result).toEqual(
      {},
    );
  });

  it("links with the account's password: posts it, then navigates to Ward", async () => {
    const navigate = vi.fn();
    const fetch = vi.fn(async () => json(200, { url: "https://example.com/ward-api/oidc/auth?x=2" }));
    const client = createAuthClient({ basePath: "/a", fetch, navigate });

    expect(await client.startWardLink("my local password")).toEqual({ ok: true });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/a/ward/link");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ currentPassword: "my local password" });
    expect(navigate).toHaveBeenCalledWith("https://example.com/ward-api/oidc/auth?x=2");
  });

  it("stays on the page, still signed in, when a link or unlink's password is wrong", async () => {
    const navigate = vi.fn();
    const responses = [
      json(200, { user: alice, session, ward: wardOn }),
      json(401, { error: "invalid_credentials" }),
      json(401, { error: "invalid_credentials" }),
      json(429, { error: "too_many_attempts", retryAfterSeconds: 600 }),
    ];
    const client = createAuthClient({ basePath: "/a", fetch: async () => responses.shift()!, navigate });
    await client.refresh();

    expect(await client.startWardLink("not it")).toEqual({
      ok: false,
      error: { code: "invalid_credentials", status: 401 },
    });
    expect(await client.unlinkWard("not it")).toEqual({
      ok: false,
      error: { code: "invalid_credentials", status: 401 },
    });
    expect(await client.startWardLink("not it either")).toEqual({
      ok: false,
      error: { code: "too_many_attempts", status: 429, retryAfterSeconds: 600 },
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(client.getState()).toMatchObject({ status: "signed_in", user: alice });
  });

  it("unlinks with the account's password, and is signed out when the session began with Ward", async () => {
    const responses = [
      json(200, {
        user: alice,
        session: { origin: "ward", expiresAt: 1 },
        ward: { ...wardOn, linked: true },
      }),
      json(200, { signedOut: true }),
    ];
    const fetch = vi.fn(async () => responses.shift()!);
    const client = createAuthClient({ basePath: "/a", fetch });
    await client.refresh();
    expect(await client.unlinkWard("my local password")).toEqual({ ok: true });
    expect(client.getState()).toEqual({ status: "signed_out", ward: wardOn });
    const [url, init] = fetch.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe("/a/ward/unlink");
    expect(JSON.parse(String(init.body))).toEqual({ currentPassword: "my local password" });
  });

  it("sets a local password and refreshes, or reports reauthentication_required", async () => {
    const fetch = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/session")
        ? json(200, { user: { ...alice, hasPassword: true }, session, ward: wardOn })
        : json(204, undefined),
    );
    const client = createAuthClient({ basePath: "/a", fetch });
    expect(await client.setLocalPassword("a long new password")).toEqual({ ok: true });
    expect(client.getState()).toMatchObject({ status: "signed_in", user: { hasPassword: true } });
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ newPassword: "a long new password" });

    const refusing = createAuthClient({
      basePath: "/a",
      fetch: async () => json(403, { error: "reauthentication_required" }),
    });
    expect(await refusing.setLocalPassword("a long new password")).toEqual({
      ok: false,
      error: { code: "reauthentication_required", status: 403 },
    });
  });

  it("signs out of Ward too: signed out here, then off to Ward's end-session page", async () => {
    const navigate = vi.fn();
    const client = createAuthClient({
      basePath: "/a",
      fetch: async () => json(200, { url: "https://example.com/ward-api/oidc/session/end?x" }),
      navigate,
    });
    expect(await client.signOutOfWard()).toEqual({ ok: true });
    expect(client.getState()).toMatchObject({ status: "signed_out" });
    expect(navigate).toHaveBeenCalledWith("https://example.com/ward-api/oidc/session/end?x");

    const local = createAuthClient({
      basePath: "/a",
      fetch: async () => json(200, { url: null }),
      navigate,
    });
    await local.signOutOfWard();
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});

describe("the hooks", () => {
  it("render nothing of their own and start in the loading state", () => {
    configureAuth({ basePath: "/a", fetch: async () => json(200, { user: null, session: null }) });

    let seen: unknown;
    function Probe() {
      const sessionState = useSession();
      const login = useLogin();
      useLogout();
      useChangePassword();
      useRegister();
      useWardLink();
      useWardUnlink();
      useSetLocalPassword();
      useWardSignOut();
      const ward = useWardSignIn();
      seen = {
        status: sessionState.status,
        pending: login.pending,
        error: login.error,
        wardError: ward.error,
      };
      return null;
    }

    expect(renderToString(createElement(Probe))).toBe("");
    expect(seen).toEqual({ status: "loading", pending: false, error: null, wardError: null });
  });

  it("take the account's password to link and unlink", () => {
    expectTypeOf<ReturnType<typeof useWardLink>["link"]>().parameters.toEqualTypeOf<[currentPassword: string]>();
    expectTypeOf<ReturnType<typeof useWardUnlink>["unlink"]>().parameters.toEqualTypeOf<[currentPassword: string]>();
  });
});
