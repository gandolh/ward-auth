// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConsoleRoutes } from "./routes.js";

const NOT_CHECKED = "Ward didn't answer, so this page can't tell whether the console is open. Reload in a moment.";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(session: () => Promise<Response>): void {
  vi.stubGlobal("fetch", session);
  render(
    <MemoryRouter initialEntries={["/console"]}>
      <ConsoleRoutes />
    </MemoryRouter>,
  );
}

const answer = (status: number) => () => Promise.resolve(new Response("{}", { status }));
const form = () => screen.findByRole("button", { name: "Sign in to the console" });

describe("the console's first check", () => {
  it("waits without a form while Ward has not answered", () => {
    open(() => new Promise<Response>(() => {}));
    expect(screen.getByText("Checking for a console session…")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the form alone when there is no console session", async () => {
    open(answer(401));
    expect(await form()).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["a 502", answer(502)],
    ["no answer", () => Promise.reject(new TypeError("offline"))],
  ])("says Ward didn't answer, over the form, after %s", async (_, session) => {
    open(session);
    expect(await form()).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(NOT_CHECKED);
    expect(screen.getByRole("alert").textContent).not.toContain("Signed out");
  });
});

describe("the console's sign-out", () => {
  const FAILED = "The console may still be open. Ward didn’t answer. Try again in a moment.";
  const offline = () => Promise.reject(new TypeError("offline"));
  const gone = () => Promise.resolve(new Response(null, { status: 204 }));

  async function openSignedIn(): Promise<{ whenSigningOut: (reply: () => Promise<Response>) => void }> {
    const now = Date.now();
    const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();
    const session = { id: "s1", createdAt: at(0), lastSeenAt: at(0), idleExpiresAt: at(900) };
    let signOut = gone;
    vi.stubGlobal("fetch", (url: string) => {
      if (url.endsWith("/console/logout")) return signOut();
      const body = url.endsWith("/console/session")
        ? { session: { ...session, absoluteExpiresAt: at(3600), idleTimeoutSeconds: 900 } }
        : { accounts: [], total: 0, limit: 50, offset: 0 };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    render(
      <MemoryRouter initialEntries={["/console"]}>
        <ConsoleRoutes />
      </MemoryRouter>,
    );
    await screen.findByRole("button", { name: "Sign out" });
    return {
      whenSigningOut: (reply) => {
        signOut = reply;
      },
    };
  }

  const press = () => {
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  };

  it.each([
    ["a 502", answer(502)],
    ["no answer", offline],
  ])("keeps the screen and says so after %s, and works again once Ward is back", async (_, reply) => {
    const { whenSigningOut } = await openSignedIn();
    whenSigningOut(reply);
    press();
    const alert = (await screen.findByRole("alert")).textContent;
    expect(alert).toContain("Sign-out not confirmed");
    expect(alert).toContain(FAILED);
    expect(screen.getByRole("navigation", { name: "Console sections" })).toBeTruthy();
    expect(screen.queryByText("Signed out of the console.")).toBeNull();

    whenSigningOut(gone);
    press();
    expect(await form()).toBeTruthy();
    expect(screen.getByText("Signed out of the console.")).toBeTruthy();
  });

  it.each([
    ["a 204", gone],
    ["a 401", answer(401)],
  ])("goes to the form after %s", async (_, reply) => {
    const { whenSigningOut } = await openSignedIn();
    whenSigningOut(reply);
    press();
    expect(await form()).toBeTruthy();
    expect(screen.getByText("Signed out of the console.")).toBeTruthy();
    expect(screen.queryByText(/may still be open/)).toBeNull();
  });
});
