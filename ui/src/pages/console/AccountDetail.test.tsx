// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function open(apps: () => Promise<Response>): void {
  vi.stubGlobal("fetch", (url: string) => {
    const path = url.replace("/ward-api/console", "");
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
