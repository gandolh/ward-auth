import { afterEach, describe, expect, it, vi } from "vitest";

import { changeOwnPassword, revokeOtherSessions } from "./api.js";
import { readSession, withSession } from "./session.js";

/** Ward as the page sees it, with the access cookie already run out. */
function ward(options: { refresh?: "ok" | "refused"; sessionDown?: boolean; anotherTabRenewed?: boolean } = {}) {
  let access = false;
  const calls: string[] = [];
  const json = (status: number, body: object) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", (url: string) => {
    const path = url.replace("/ward-api", "");
    calls.push(path);
    if (path === "/session") {
      if (options.sessionDown === true) return Promise.reject(new TypeError("offline"));
      if (options.anotherTabRenewed === true) access = true;
      return json(200, access ? { active: true, subject: "s", username: "alice" } : { active: false });
    }
    if (path === "/refresh") {
      if (options.refresh === "refused") return json(401, { error: "invalid_refresh" });
      access = true;
      return json(200, { subject: "s" });
    }
    if (!access) return json(401, { error: "unauthorized" });
    if (path === "/account/password") return json(401, { error: "invalid_credentials" });
    return json(200, { revoked: 2 });
  });
  return { calls, count: (path: string) => calls.filter((call) => call === path).length };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("withSession", () => {
  it("renews a session that ran out and sends the call again", async () => {
    const server = ward();
    await expect(withSession(revokeOtherSessions)).resolves.toEqual({ revoked: 2 });
    expect(server.count("/refresh")).toBe(1);
    expect(server.count("/account/sessions/revoke-others")).toBe(2);
  });

  it("sends the call again without a refresh when another tab renewed the session", async () => {
    const server = ward({ anotherTabRenewed: true });
    // the first send reaches Ward before anything reads the session, so it is refused
    await expect(withSession(revokeOtherSessions)).resolves.toEqual({ revoked: 2 });
    expect(server.count("/refresh")).toBe(0);
  });

  it("stays refused, and sends once, when the renewal is refused", async () => {
    const server = ward({ refresh: "refused" });
    await expect(withSession(revokeOtherSessions)).rejects.toMatchObject({ code: "unauthorized" });
    expect(server.count("/account/sessions/revoke-others")).toBe(1);
  });

  it("says Ward is unreachable when the renewal gets no answer", async () => {
    const server = ward({ sessionDown: true });
    await expect(withSession(revokeOtherSessions)).rejects.toMatchObject({ code: "unreachable" });
    expect(server.count("/account/sessions/revoke-others")).toBe(1);
  });

  it("renews once for two calls at once", async () => {
    const server = ward();
    await Promise.all([withSession(revokeOtherSessions), withSession(revokeOtherSessions)]);
    expect(server.count("/refresh")).toBe(1);
  });

  it("sends a wrong current password once more after renewing the session, and no more", async () => {
    const server = ward();
    const refused = withSession(() => changeOwnPassword("wrong", "a-new-password"));
    await expect(refused).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(server.count("/account/password")).toBe(2);
  });
});

describe("readSession", () => {
  it.each([
    ["an active session", { anotherTabRenewed: true }, { status: "signed-in", username: "alice" }],
    ["a session that needs a refresh", {}, { status: "unreachable" }],
  ])(
    "only asks, when another tab holds the turn for too long, with %s",
    { timeout: 8_000 },
    async (_, options, shown) => {
      const server = ward(options);
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let granted = () => {};
      const holding = new Promise<void>((resolve) => {
        granted = resolve;
      });
      const otherTab = navigator.locks.request("ward-session", () => {
        granted();
        return held;
      });
      await holding;
      try {
        await expect(readSession()).resolves.toMatchObject(shown);
        expect(server.count("/refresh")).toBe(0);
      } finally {
        release();
        await otherTab;
      }
    },
  );

  it("still renews in a browser that refuses the lock", async () => {
    const server = ward();
    const refusal = new DOMException("Access to the Locks API is denied", "SecurityError");
    vi.stubGlobal("navigator", { locks: { request: () => Promise.reject(refusal) } });
    await expect(readSession()).resolves.toMatchObject({ status: "signed-in", username: "alice" });
    expect(server.count("/refresh")).toBe(1);
  });

  it("still renews in a browser without Web Locks", async () => {
    ward();
    vi.stubGlobal("navigator", {});
    await expect(readSession()).resolves.toMatchObject({ status: "signed-in", username: "alice" });
  });
});
