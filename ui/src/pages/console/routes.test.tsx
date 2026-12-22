// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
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
