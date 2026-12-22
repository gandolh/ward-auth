// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConsoleRoutes } from "./routes.js";

const json = (status: number, body: object) => Promise.resolve(new Response(JSON.stringify(body), { status }));

const later = new Date(Date.now() + 3_600_000).toISOString();
const session = { idleExpiresAt: later, absoluteExpiresAt: later, idleTimeoutSeconds: 3600 };
const app = {
  slug: "atrium",
  name: "Atrium",
  publicRegistration: true,
  baselineRole: "reader",
  createdAt: later,
  updatedAt: later,
  oidc: { redirectUris: [], postLogoutRedirectUris: [], jwks: null },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(grants: () => Promise<Response>): void {
  vi.stubGlobal("fetch", (url: string) => {
    const path = url.replace("/ward-api/console", "");
    if (path === "/session") return json(200, { session });
    if (path === "/apps/atrium") return json(200, { app, grantCount: 1 });
    if (path.startsWith("/grants")) return grants();
    throw new Error(`unexpected request ${path}`);
  });
  render(
    <MemoryRouter initialEntries={["/console/apps/atrium"]}>
      <ConsoleRoutes />
    </MemoryRouter>,
  );
}

const page = () => document.body.textContent;

async function askToClose(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Close registration" }));
  await screen.findByRole("heading", { name: "Close registration for atrium?" });
}

describe("who can reach an app", () => {
  it("lists the grants in a box a keyboard can reach, to scroll a table wider than it", async () => {
    open(() =>
      json(200, {
        grants: [{ subject: "s-ana", appSlug: "atrium", role: "admin", grantedAt: later, grantedBy: "superuser" }],
      }),
    );
    const box = await screen.findByRole("region", { name: "Grants" });
    box.focus();
    expect(document.activeElement).toBe(box);
    expect(box.querySelector("table")?.textContent).toContain("s-ana");
  });

  it("says it is loading, and claims nothing about who holds a grant", async () => {
    open(() => new Promise<Response>(() => {}));
    expect(await screen.findByText("Loading the grants…")).toBeTruthy();
    expect(page()).not.toContain("Nobody.");
    expect(screen.queryByRole("heading", { name: "Nobody" })).toBeNull();
    await askToClose();
    expect(page()).toContain("Everyone already holding a grant here keeps it.");
    expect(page()).not.toContain("0 people");
  });

  it("says the grants did not load, and Try again brings the list", async () => {
    let up = false;
    open(() =>
      up
        ? json(200, {
            grants: [{ subject: "s-ana", appSlug: "atrium", role: "admin", grantedAt: later, grantedBy: "superuser" }],
          })
        : json(502, {}),
    );
    expect(await screen.findByRole("heading", { name: "The grants did not load" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Nobody" })).toBeNull();
    expect(page()).not.toContain("0 people");

    up = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "s-ana" })).toBeTruthy();
    expect(screen.queryByText("The grants did not load")).toBeNull();
  });

  it("says Nobody for a list that arrived empty", async () => {
    open(() => json(200, { grants: [] }));
    expect(await screen.findByRole("heading", { name: "Nobody" })).toBeTruthy();
    await askToClose();
    expect(page()).toContain("The 0 people already holding a grant here keep it.");
  });
});
