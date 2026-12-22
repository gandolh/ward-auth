import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Session } from "./session.js";

// Paths of .claude/skills/verify-sessions/Sessions.tla in the page's own code: several tabs of one browser, each with
// its own copy of session.ts, and one cookie jar. Ward is a fake with the answers that
// api/src/auth/sessions.replay.test.ts gets from the real routes.

const tabName = new AsyncLocalStorage<string>();

interface Step {
  name: string;
  run: () => void;
}

class Browser {
  /** The session's tokens are numbered from 1. Only the newest can be used. */
  newest = 1;
  sessionLive = true;
  private refreshCookie = 1;
  private accessCookie = false;
  private waiting: Step[] = [];

  readonly fetch = (url: string): Promise<Response> => {
    const path = url.replace("/ward-api", "");
    const name = `${tabName.getStore() ?? "a tab"} ${path}`;
    const token = this.refreshCookie;
    const access = this.accessCookie;
    return new Promise((resolve) => {
      this.waiting.push({
        name: `${name} reaches Ward`,
        run: () => {
          const answer = path === "/refresh" ? this.refresh(token) : this.session(access);
          this.waiting.push({
            name: `${name} is answered`,
            run: () => {
              answer.cookies?.();
              resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
            },
          });
        },
      });
    });
  };

  private session(access: boolean): { status: number; body: object; cookies?: () => void } {
    const active = access && this.sessionLive;
    return { status: 200, body: active ? { active, subject: "s", username: "alice", grants: {} } : { active } };
  }

  private refresh(token: number): { status: number; body: object; cookies?: () => void } {
    const refused = { status: 401, body: { error: "invalid_refresh" } };
    if (this.sessionLive && token === this.newest) {
      const next = ++this.newest;
      return {
        status: 200,
        body: { subject: "s" },
        cookies: () => {
          this.refreshCookie = next;
          this.accessCookie = true;
        },
      };
    }
    if (this.sessionLive && token === this.newest - 1) return refused;
    this.sessionLive = false;
    return {
      ...refused,
      cookies: () => {
        this.refreshCookie = 0;
        this.accessCookie = false;
      },
    };
  }

  /** Runs the tabs' requests in the given order. A step outside the list runs when no listed one is waiting. */
  async run(tabs: Promise<Session>[], order: readonly string[]): Promise<Session["status"][]> {
    let open = true;
    const shown = Promise.all(tabs).finally(() => {
      open = false;
    });
    const rank = ({ name }: Step): number => (order.includes(name) ? order.indexOf(name) : order.length);
    while (open) {
      await new Promise((resolve) => setImmediate(resolve));
      const next = [...this.waiting].sort((a, b) => rank(a) - rank(b))[0];
      if (next === undefined) continue;
      this.waiting.splice(this.waiting.indexOf(next), 1);
      next.run();
    }
    return (await shown).map((session) => session.status);
  }
}

async function openTabs(count: number): Promise<{ browser: Browser; tabs: Promise<Session>[] }> {
  const browser = new Browser();
  vi.stubGlobal("fetch", browser.fetch);
  const tabs: Promise<Session>[] = [];
  for (let n = 1; n <= count; n++) {
    vi.resetModules();
    const { readSession } = await import("./session.js");
    tabs.push(tabName.run(`tab ${n}`, () => readSession()));
  }
  return { browser, tabs };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

type Reads = [reaches: string, answered: string];
const reads = (n: number): Reads => [`tab ${n} /session reaches Ward`, `tab ${n} /session is answered`];
const refreshes = (n: number): Reads => [`tab ${n} /refresh reaches Ward`, `tab ${n} /refresh is answered`];

describe("two tabs come back after a long time and refresh with one token", () => {
  const [first, second] = [refreshes(1), refreshes(2)];
  const order = [...reads(1), ...reads(2), first[0], second[0], first[1], second[1]];

  it("the first tab shows the account, and the session goes on", async () => {
    const { browser, tabs } = await openTabs(2);
    const [shown] = await browser.run(tabs, order);
    expect(shown).toBe("signed-in");
    expect(browser.sessionLive).toBe(true);
  });

  it.fails("ATabThatLostStaysSignedIn: the second tab shows the account too", async () => {
    const { browser, tabs } = await openTabs(2);
    const [, shown] = await browser.run(tabs, order);
    expect(shown).toBe("signed-in");
  });
});

describe("a third tab refreshes with the new token before the second tab's request arrives", () => {
  const third = reads(3);
  const order = [...reads(1), ...reads(2), third[0], ...refreshes(1), third[1], ...refreshes(3), ...refreshes(2)];

  it.fails("NoTabEndsTheSessionInTheTenSeconds: the session goes on", async () => {
    const { browser, tabs } = await openTabs(3);
    await browser.run(tabs, order);
    expect(browser.sessionLive).toBe(true);
  });
});
