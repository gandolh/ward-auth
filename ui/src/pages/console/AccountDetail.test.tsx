// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConsoleRoutes } from "./routes.js";

const json = (status: number, body: object) => Promise.resolve(new Response(JSON.stringify(body), { status }));

const later = new Date(Date.now() + 3_600_000).toISOString();
const session = { idleExpiresAt: later, absoluteExpiresAt: later, idleTimeoutSeconds: 3600 };
const account = {
  subject: "s-ana",
  username: "ana",
  email: null,
  emailVerified: false,
  disabled: false,
  disabledAt: null,
  createdAt: later,
  updatedAt: later,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(apps: () => Promise<Response>, others: Record<string, () => Promise<Response>> = {}): void {
  vi.stubGlobal("fetch", (url: string) => {
    const path = url.replace("/ward-api/console", "");
    const other = others[path];
    if (other !== undefined) return other();
    if (path === "/session") return json(200, { session });
    if (path === "/accounts/s-ana") return json(200, { account, grants: [], liveSessions: 0 });
    if (path === "/accounts/s-ana/sessions") return json(200, { sessions: [] });
    if (path === "/apps") return apps();
    throw new Error(`unexpected request ${path}`);
  });
  render(
    <MemoryRouter initialEntries={["/console/accounts/s-ana"]}>
      <ConsoleRoutes />
    </MemoryRouter>,
  );
}

const choice = () => screen.findByLabelText<HTMLSelectElement>("App");
const failed = () => screen.queryByRole("heading", { name: "The apps did not load" });

describe("deleting an account", () => {
  it("is asked for by a button without the name, and the question names the account", async () => {
    open(() => json(200, { apps: [] }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete this account" }));
    expect(await screen.findByRole("alertdialog", { name: "Delete ana?" })).toBeTruthy();
  });
});

describe("the app choice under Access", () => {
  it("is disabled while the apps load", async () => {
    open(() => new Promise<Response>(() => {}));
    expect((await choice()).disabled).toBe(true);
    expect(failed()).toBeNull();
  });

  it("says the apps did not load, and Try again brings them", async () => {
    let up = false;
    open(() => (up ? json(200, { apps: [{ slug: "atrium", name: "Atrium" }] }) : json(502, {})));
    expect(await screen.findByRole("heading", { name: "The apps did not load" })).toBeTruthy();
    expect((await choice()).disabled).toBe(true);

    up = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("option", { name: "atrium, Atrium" })).toBeTruthy();
    expect((await choice()).disabled).toBe(false);
    expect(failed()).toBeNull();
  });

  it("is open, with no alert, when the list arrived empty", async () => {
    open(() => json(200, { apps: [] }));
    const select = await choice();
    await waitFor(() => {
      expect(select.disabled).toBe(false);
    });
    expect(failed()).toBeNull();
  });
});

describe("a console sign-out", () => {
  function signOut(answer: () => Promise<Response>): void {
    open(() => json(200, { apps: [] }), { "/logout": answer });
  }

  it("that gets no answer keeps the console open and says so", async () => {
    signOut(() => Promise.reject(new TypeError("Failed to fetch")));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign-out not confirmed" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("of a console session that is over already shows the sign-in form", async () => {
    signOut(() => json(401, { error: "unauthorized" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByText("Signed out of the console.")).toBeTruthy();
  });
});

describe("a change that gets no answer", () => {
  it("says it may have been made, and loads the account again", async () => {
    let renamed = false;
    open(() => json(200, { apps: [] }), {
      "/accounts/s-ana": () =>
        json(200, { account: { ...account, username: renamed ? "bea" : "ana" }, grants: [], liveSessions: 0 }),
      "/accounts/s-ana/username": () => {
        renamed = true;
        return Promise.reject(new TypeError("Failed to fetch"));
      },
    });
    fireEvent.change(await screen.findByLabelText(/^Username/), { target: { value: "bea" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const question = await screen.findByRole("alertdialog");
    fireEvent.click(within(question).getByRole("button", { name: "Rename" }));

    expect(await screen.findByRole("heading", { level: 1, name: "bea" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "No answer from Ward" })).toBeTruthy();
    expect(screen.getByText(/the change may have been made/)).toBeTruthy();
  });
});
