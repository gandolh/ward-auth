// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { holdTheTurn } from "../lib/test-support.js";
import { Account } from "./Account.js";

let access = true;
let calls: string[] = [];
// what a path answers instead of its usual reply: a status, or nothing at all
let broken: Record<string, number | "silent"> = {};
const NO_ADDRESS = { username: "alice", email: null, emailVerified: false };
let account: { username: string; email: string | null; emailVerified: boolean } = NO_ADDRESS;

const json = (status: number, body: object) =>
  Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }));

beforeEach(() => {
  access = true;
  calls = [];
  broken = {};
  account = NO_ADDRESS;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const path = url.replace("/ward-api", "");
    calls.push(path);
    const fault = broken[path];
    if (fault !== undefined)
      return fault === "silent" ? Promise.reject(new TypeError("Failed to fetch")) : json(fault, {});
    if (path === "/session")
      return json(200, access ? { active: true, subject: "s", username: "alice" } : { active: false });
    if (path === "/refresh") {
      access = true;
      return json(200, { subject: "s" });
    }
    if (path === "/apps") return json(200, []);
    if (!access) return json(401, { error: "unauthorized" });
    if (path === "/account/sessions/revoke-others") return json(200, { revoked: 2 });
    if (path === "/account/password") {
      const body = JSON.parse(init.body as string) as { currentPassword: string };
      return body.currentPassword === "right-password"
        ? json(200, { sessionsRevoked: 0 })
        : json(401, { error: "invalid_credentials" });
    }
    return json(200, account);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open(email = "None on record. This account was created from the console."): Promise<void> {
  render(
    <MemoryRouter>
      <Account />
    </MemoryRouter>,
  );
  await screen.findByText(email);
}

const field = (label: string): HTMLElement => screen.getByLabelText(label);

const fill = (label: string, value: string): void => {
  fireEvent.change(field(label), { target: { value } });
};

const press = (name: string): void => {
  fireEvent.click(screen.getByText(name, { selector: "button" }));
};

function changePassword(current: string): void {
  fill("Current password", current);
  fill("New password", "a-new-password");
  fill("New password again", "a-new-password");
  press("Change password");
}

const sent = (path: string) => calls.filter((call) => call === path).length;

/** Long enough for a request that waits for nothing to have left. */
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("the account page, left open until the access cookie ran out", () => {
  it("changes the password", async () => {
    await open();
    access = false;
    changePassword("right-password");
    expect(await screen.findByText(/^Password changed\./)).toBeTruthy();
  });

  it("signs out the other devices and says how many", async () => {
    await open();
    access = false;
    press("Sign out my other devices");
    expect(await screen.findByText("2 other sessions signed out.")).toBeTruthy();
  });
});

describe("the notice that an email address isn't confirmed", () => {
  const NOTICE =
    "Your email address isn't confirmed. Nothing is blocked by that. Confirming an address doesn't unlock anything in " +
    "Ward. If you got a confirmation link, it works for 24 hours, and Ward can't send a new one.";

  it("shows for an address that isn't confirmed", async () => {
    account = { username: "alice", email: "alice@example.com", emailVerified: false };
    await open("alice@example.com (unconfirmed)");
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });

  it("doesn't show for a confirmed address", async () => {
    account = { username: "alice", email: "alice@example.com", emailVerified: true };
    await open("alice@example.com (confirmed)");
    expect(screen.queryByText(/email address isn't confirmed/)).toBeNull();
  });

  it("doesn't show for an account with no address", async () => {
    await open();
    expect(screen.queryByText(/email address isn't confirmed/)).toBeNull();
  });
});

describe("the password form", () => {
  it("sends nothing while a field is empty, and marks and focuses the first one", async () => {
    await open();
    fill("Current password", "right-password");
    press("Change password");
    expect(sent("/account/password")).toBe(0);
    expect(document.activeElement).toBe(screen.getByLabelText("New password"));
    expect(screen.getByLabelText("New password").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("Current password").getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText(/The password wasn't changed/)).toBeNull();
  });

  it("drops the success notice when the next try fails", async () => {
    await open();
    changePassword("right-password");
    await screen.findByText(/^Password changed\./);
    changePassword("wrong-password");
    expect(await screen.findByText("That's not your current password.")).toBeTruthy();
    expect(screen.queryByText(/^Password changed\./)).toBeNull();
    expect(sent("/account/password")).toBe(2);
  });
});

describe("a sign-out", () => {
  const leave = () => {
    const replace = vi.fn();
    vi.stubGlobal("location", { replace });
    return replace;
  };

  const FAILED = "You may still be signed in here. Ward didn't answer. Try again in a moment.";
  const NOT_SENT = "You're still signed in here. Try again in a moment.";
  const goesToTheSignInPage = (replace: ReturnType<typeof leave>) =>
    vi.waitFor(() => {
      expect(replace).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\/login/));
    });

  it.each(["silent", 502] as const)("that fails (%s) keeps the account and says so", async (fault) => {
    await open();
    const replace = leave();
    broken["/refresh/logout"] = fault;
    press("Sign out");
    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText("Ends this session only, on this device. Signed in as alice.")).toBeTruthy();
    expect(screen.getByText("Sign out", { selector: "button" }).hasAttribute("disabled")).toBe(false);

    broken = {};
    press("Sign out");
    await goesToTheSignInPage(replace);
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it.each([204, 401])("that Ward answers with %d goes to the sign-in page", async (status) => {
    await open();
    const replace = leave();
    broken["/refresh/logout"] = status;
    press("Sign out");
    await goesToTheSignInPage(replace);
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it("waits for another tab's turn, and says signed out only once it is", async () => {
    await open();
    const replace = leave();
    const letGo = await holdTheTurn();
    press("Sign out");
    await aMoment();
    expect(sent("/refresh/logout")).toBe(0);
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByText("You're signed out")).toBeNull();
    expect(screen.getByText("Signing out…", { selector: "button" }).hasAttribute("disabled")).toBe(true);

    await letGo();
    await goesToTheSignInPage(replace);
    expect(sent("/refresh/logout")).toBe(1);
  });

  it("whose turn doesn't come sends nothing and says so, and the next press signs out", async () => {
    await open();
    const replace = leave();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => timeout(ms / 100));
    const letGo = await holdTheTurn();
    press("Sign out");
    expect(await screen.findByText(NOT_SENT)).toBeTruthy();
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText("Sign out", { selector: "button" }).hasAttribute("disabled")).toBe(false);

    await letGo();
    await aMoment();
    expect(sent("/refresh/logout")).toBe(0);
    press("Sign out");
    await goesToTheSignInPage(replace);
    expect(sent("/refresh/logout")).toBe(1);
    expect(screen.queryByText(NOT_SENT)).toBeNull();
  });
});

describe("a password change while another tab has the turn", () => {
  it("waits, and says the password changed only once it is", async () => {
    await open();
    const letGo = await holdTheTurn();
    changePassword("right-password");
    await aMoment();
    expect(sent("/account/password")).toBe(0);
    expect(screen.queryByText(/^Password changed\./)).toBeNull();

    await letGo();
    expect(await screen.findByText(/^Password changed\./)).toBeTruthy();
    expect(sent("/account/password")).toBe(1);
  });

  it("renews a session that ran out while it waited, and doesn't wait for its own turn", async () => {
    await open();
    const letGo = await holdTheTurn();
    changePassword("right-password");
    access = false;
    await letGo();
    expect(await screen.findByText(/^Password changed\./)).toBeTruthy();
    expect(sent("/refresh")).toBe(1);
  });
});

describe("a password change that gets no answer", () => {
  it("says the password may have changed", async () => {
    await open();
    broken["/account/password"] = "silent";
    changePassword("right-password");
    expect(
      await screen.findByText(
        "Ward didn't answer, so the password may have changed. If you're signed out, sign in with the new one.",
      ),
    ).toBeTruthy();
  });
});
