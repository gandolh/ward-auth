import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Session } from "./session.js";

// Paths of .claude/skills/verify-sessions/Sessions.tla and SecondSignIn.tla in the page's own code: several tabs of one
// browser, each with its own copy of session.ts, and one cookie jar. Ward is a fake with the answers that
// api/src/auth/sessions.replay.test.ts and ended-session-change.replay.test.ts get from the real routes.

type Page = typeof import("./session.js");

const tabName = new AsyncLocalStorage<string>();

interface Step {
  name: string;
  run: () => void;
}

interface Answer {
  status: number;
  body?: object;
  cookies?: () => void;
}

/** What a request carries: the session a cookie names, 0 for none, and which of the session's tokens. */
interface Cookies {
  refresh: { session: number; token: number };
  access: number;
}

const NO_COOKIES: Cookies = { refresh: { session: 0, token: 0 }, access: 0 };

class Browser {
  /** The sessions that began in this browser, the first one first. A session's tokens are numbered from 1. */
  readonly sessions = [{ live: true, newest: 1 }];
  jar: Cookies;
  private waiting: Step[] = [];

  /** `access`: the session its access cookie names, 0 once that cookie has run out. */
  constructor(access: 0 | 1 = 0) {
    this.jar = { refresh: { session: 1, token: 1 }, access };
  }

  /** The numbers of the sessions that are open. */
  get live(): number[] {
    return this.sessions.flatMap(({ live }, index) => (live ? [index + 1] : []));
  }

  readonly fetch = (url: string): Promise<Response> => {
    const path = url.replace("/ward-api", "");
    const name = `${tabName.getStore() ?? "a tab"} ${path}`;
    const shown = this.jar;
    return new Promise((resolve) => {
      this.waiting.push({
        name: `${name} reaches Ward`,
        run: () => {
          const answer = this.ward(path, shown);
          this.waiting.push({
            name: `${name} is answered`,
            run: () => {
              answer.cookies?.();
              resolve(
                new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status }),
              );
            },
          });
        },
      });
    });
  };

  private ward(path: string, shown: Cookies): Answer {
    if (path === "/session") return this.session(shown.access);
    if (path === "/refresh") return this.refresh(shown.refresh);
    if (path === "/refresh/login") return this.opensAfter(shown.refresh.session);
    if (path === "/refresh/logout") {
      this.end(shown.refresh.session);
      return { status: 204, cookies: this.sets(NO_COOKIES) };
    }
    if (path === "/account/password") {
      if (this.live.includes(shown.access)) return this.opensAfter(shown.access);
      return { status: 401, body: { error: "unauthorized" } };
    }
    throw new Error(`the fake Ward has no ${path}`);
  }

  private sets(cookies: Cookies): () => void {
    return () => {
      this.jar = cookies;
    };
  }

  private end(session: number): void {
    const ended = this.sessions[session - 1];
    if (ended !== undefined) ended.live = false;
  }

  /** A sign-in and a password change: the session they were shown ends, and a new one opens. */
  private opensAfter(session: number): Answer {
    this.end(session);
    const opened = this.sessions.push({ live: true, newest: 1 });
    return {
      status: 200,
      body: { subject: "s" },
      cookies: this.sets({ refresh: { session: opened, token: 1 }, access: opened }),
    };
  }

  private session(access: number): Answer {
    const active = this.live.includes(access);
    return { status: 200, body: active ? { active, subject: "s", username: "alice", grants: {} } : { active } };
  }

  private refresh({ session, token }: Cookies["refresh"]): Answer {
    const refused = { status: 401, body: { error: "invalid_refresh" } };
    const shown = this.sessions[session - 1];
    if (shown?.live === true && token === shown.newest) {
      shown.newest += 1;
      return {
        status: 200,
        body: { subject: "s" },
        cookies: this.sets({ refresh: { session, token: shown.newest }, access: session }),
      };
    }
    if (shown?.live === true && token === shown.newest - 1) return refused;
    this.end(session);
    return { ...refused, cookies: this.sets(NO_COOKIES) };
  }

  /** Runs the tabs' requests in the given order. A step outside the list runs when no listed one is waiting. */
  async run<T>(
    tabs: Promise<T>[],
    order: readonly string[],
    held: (step: string) => boolean = () => false,
  ): Promise<T[]> {
    let open = true;
    const shown = Promise.all(tabs).finally(() => {
      open = false;
    });
    const rank = ({ name }: Step): number => (order.includes(name) ? order.indexOf(name) : order.length);
    while (open) {
      await new Promise((resolve) => setImmediate(resolve));
      const next = this.waiting.filter((step) => !held(step.name)).sort((a, b) => rank(a) - rank(b))[0];
      if (next === undefined) continue;
      this.waiting.splice(this.waiting.indexOf(next), 1);
      next.run();
    }
    return shown;
  }
}

const reading = async (page: Page): Promise<Session["status"]> => (await page.readSession()).status;

/** One tab for each entry, and what the tab does first. */
async function openTabsThat<T>(
  does: ((page: Page) => Promise<T>)[],
  browser = new Browser(),
): Promise<{ browser: Browser; tabs: Promise<T>[] }> {
  vi.stubGlobal("fetch", browser.fetch);
  const tabs: Promise<T>[] = [];
  for (const [index, act] of does.entries()) {
    vi.resetModules();
    const page = await import("./session.js");
    tabs.push(tabName.run(`tab ${index + 1}`, () => act(page)));
  }
  return { browser, tabs };
}

const openTabs = (count: number) => openTabsThat(Array.from({ length: count }, () => reading));

afterEach(() => {
  vi.unstubAllGlobals();
});

type Steps = [reaches: string, answered: string];
const sends = (n: number, path: string): Steps => [`tab ${n} ${path} reaches Ward`, `tab ${n} ${path} is answered`];
const reads = (n: number): Steps => sends(n, "/session");
const refreshes = (n: number): Steps => sends(n, "/refresh");

describe("two tabs come back after a long time and refresh with one token", () => {
  const [first, second] = [refreshes(1), refreshes(2)];
  const order = [...reads(1), ...reads(2), first[0], second[0], first[1], second[1]];

  it("the first tab shows the account, and the session goes on", async () => {
    const { browser, tabs } = await openTabs(2);
    const [shown] = await browser.run(tabs, order);
    expect(shown).toBe("signed-in");
    expect(browser.live).toEqual([1]);
  });

  it("ATabThatLostStaysSignedIn: the second tab shows the account too", async () => {
    const { browser, tabs } = await openTabs(2);
    const [, shown] = await browser.run(tabs, order);
    expect(shown).toBe("signed-in");
  });
});

describe("a third tab refreshes with the new token before the second tab's request arrives", () => {
  const third = reads(3);
  const order = [...reads(1), ...reads(2), third[0], ...refreshes(1), third[1], ...refreshes(3), ...refreshes(2)];

  it("NoTabEndsTheSessionInTheTenSeconds: the session goes on", async () => {
    const { browser, tabs } = await openTabs(3);
    await browser.run(tabs, order);
    expect(browser.live).toEqual([1]);
  });
});

describe("a tab waits more than five seconds for a tab whose requests are slow", () => {
  it(
    "ATabThatLostStaysSignedIn: it asks and spends no token, and the slow tab renews",
    { timeout: 8_000 },
    async () => {
      const { browser, tabs } = await openTabs(2);
      const [second] = await browser.run([tabs[1]!], [], (step) => step.startsWith("tab 1 "));
      expect(second).toBe("unreachable");
      expect(browser.sessions).toEqual([{ live: true, newest: 1 }]);
      await expect(browser.run([tabs[0]!], [])).resolves.toEqual(["signed-in"]);
      expect(browser.live).toEqual([1]);
    },
  );
});

describe("NoOtherSessionOfThisBrowser: a tab signs in while another tab sends a request that writes the cookie", () => {
  const signIn = (page: Page): Promise<unknown> => page.signIn("alice", "a-password");
  const signsIn = sends(1, "/refresh/login");

  // `order` is a path of the model's overlapping config, for requests that leave without waiting
  it.each<{ other: string; act: (page: Page) => Promise<unknown>; access: 0 | 1; order: string[]; left: number[] }>([
    {
      other: "signs in too",
      act: signIn,
      access: 1,
      order: [signsIn[0], sends(2, "/refresh/login")[0], signsIn[1], sends(2, "/refresh/login")[1]],
      left: [3],
    },
    {
      other: "signs out",
      act: (page) => page.signOut(),
      access: 1,
      order: [signsIn[0], sends(2, "/refresh/logout")[0], signsIn[1], sends(2, "/refresh/logout")[1]],
      left: [],
    },
    {
      other: "renews the session",
      act: reading,
      access: 0,
      order: [...reads(2), signsIn[0], refreshes(2)[0], signsIn[1], refreshes(2)[1]],
      left: [2],
    },
    {
      other: "changes the password",
      act: (page) => page.changePassword("a-password", "a-new-password"),
      access: 1,
      order: [sends(2, "/account/password")[0], signsIn[0], signsIn[1], sends(2, "/account/password")[1]],
      left: [3],
    },
  ])(
    "the other tab $other, and the cookie names the one session that is left",
    async ({ act, access, order, left }) => {
      const { browser, tabs } = await openTabsThat<unknown>([signIn, act], new Browser(access));
      await browser.run(tabs, order);
      expect(browser.live).toEqual(left);
      expect(browser.jar.refresh.session).toBe(left[0] ?? 0);
    },
  );
});
