import { afterEach, describe, expect, it, vi } from "vitest";

import { changeOwnPassword, revokeOtherSessions } from "./api.js";
import { changePassword, readSession, signIn, signOut, withSession } from "./session.js";
import { holdTheTurn } from "./test-support.js";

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
  vi.restoreAllMocks();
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
      await holdTheTurn();
      await expect(readSession()).resolves.toMatchObject(shown);
      expect(server.count("/refresh")).toBe(0);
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

describe("signIn, one of the requests that write the cookie", () => {
  const OPENED = { subject: "s", username: "alice" };

  /** A Ward whose answer waits until the test gives it. */
  function slowWard() {
    const sent: string[] = [];
    let answer = (_status: number, _body: object): void => {};
    vi.stubGlobal("fetch", (url: string) => {
      sent.push(url.replace("/ward-api", ""));
      return new Promise<Response>((resolve) => {
        answer = (status, body) => {
          resolve(new Response(JSON.stringify(body), { status }));
        };
      });
    });
    return {
      sent,
      answers: async (status: number, body: object) => {
        await vi.waitFor(() => {
          expect(sent).toHaveLength(1);
        });
        answer(status, body);
      },
    };
  }

  const refusal = new DOMException("Access to the Locks API is denied", "SecurityError");
  it.each([
    ["has no Web Locks", {}],
    ["refuses the lock", { locks: { request: () => Promise.reject(refusal) } }],
  ])("is sent without waiting in a browser that %s", async (_, browser) => {
    const ward = slowWard();
    await holdTheTurn();
    vi.stubGlobal("navigator", browser);
    const signingIn = signIn("alice", "a-password");
    await ward.answers(200, OPENED);
    await expect(signingIn).resolves.toEqual(OPENED);
    expect(ward.sent).toEqual(["/refresh/login"]);
  });

  it("sends a refused password once", async () => {
    const ward = slowWard();
    const signingIn = signIn("alice", "not-the-password");
    await ward.answers(401, { error: "invalid_credentials" });
    await expect(signingIn).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(ward.sent).toHaveLength(1);
  });

  it("still gets its answer when the browser takes the lock away in the middle", async () => {
    const ward = slowWard();
    const signingIn = signIn("alice", "a-password");
    await vi.waitFor(() => {
      expect(ward.sent).toHaveLength(1);
    });
    await navigator.locks.request("ward-session", { steal: true }, () => {});
    await ward.answers(200, OPENED);
    await expect(signingIn).resolves.toEqual(OPENED);
    expect(ward.sent).toHaveLength(1);
  });

  it("keeps the next request waiting only until a request that gets no answer runs into its limit", async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => timeout(ms / 100));
    const sent: string[] = [];
    vi.stubGlobal("fetch", (url: string, { signal }: RequestInit) => {
      sent.push(url.replace("/ward-api", ""));
      return new Promise<Response>((_, reject) => {
        signal!.addEventListener("abort", () => {
          reject(signal!.reason as Error);
        });
      });
    });
    const outcomes = await Promise.allSettled([signIn("alice", "a-password"), signIn("alice", "a-password")]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    expect(sent).toHaveLength(2);
  });
});

describe("a request whose turn doesn't come", () => {
  /**
   * Runs out every time limit up to `passed` milliseconds, so that no test waits for one. `asked` gets the length of
   * each limit in the order the page asks for them.
   */
  function ownClock(asked: number[] = []): (passed: number) => void {
    const limits: { ms: number; end: AbortController }[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const end = new AbortController();
      limits.push({ ms, end });
      asked.push(ms);
      return end.signal;
    });
    return (passed) => {
      for (const { ms, end } of limits) if (ms <= passed) end.abort(new DOMException("timed out", "TimeoutError"));
    };
  }

  /** Long enough for a request that waits for nothing to have left. */
  const aMoment = () => new Promise((resolve) => setTimeout(resolve, 20));

  it.each([
    ["a sign-in", () => signIn("alice", "a-password")],
    ["a sign-out", () => signOut()],
    ["a password change", () => changePassword("a-password", "a-new-password")],
  ])("%s waits 15 seconds, says so, and is never sent", async (_, send) => {
    const server = ward();
    const runOut = ownClock();
    const letGo = await holdTheTurn();
    const failed = vi.fn();
    const settled = send().catch(failed);

    runOut(14_999);
    await aMoment();
    expect(failed).not.toHaveBeenCalled();

    runOut(15_000);
    await settled;
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "TimeoutError" }));

    await letGo();
    await aMoment();
    expect(server.calls).toEqual([]);
  });

  it("gives a password change that goes twice 15 seconds each time", async () => {
    const server = ward();
    const runOut = ownClock();
    const answer = fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (url === "/ward-api/refresh") runOut(15_000);
      return answer(url, init);
    });
    await expect(changePassword("a-password", "a-new-password")).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(server.count("/account/password")).toBe(2);
  });

  it("gives a password change that is refused, renewed and sent again 135 seconds in all", async () => {
    const server = ward();
    const asked: number[] = [];
    ownClock(asked);
    await expect(changePassword("a-password", "a-new-password")).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(server.calls).toEqual(["/account/password", "/session", "/refresh", "/session", "/account/password"]);
    expect(asked).toEqual([15_000, 10_000, 5_000, 10_000, 60_000, 10_000, 15_000, 10_000]);
    expect(asked.reduce((sum, ms) => sum + ms, 0)).toBe(135_000);
  });
});
