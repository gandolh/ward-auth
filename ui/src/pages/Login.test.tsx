// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Login } from "./Login.js";

const OVER = "This sign-in is over";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(client: () => Promise<Response>, url = "/login?oidc=abc"): void {
  vi.stubGlobal("fetch", client);
  render(
    <MemoryRouter initialEntries={[url]}>
      <Login />
    </MemoryRouter>,
  );
}

const answer = (status: number, body: object) => () => Promise.resolve(new Response(JSON.stringify(body), { status }));
const heading = () => screen.getByRole("heading").textContent;

describe("a sign-in for an app", () => {
  it("names the app and asks for the password", async () => {
    open(answer(200, { clientId: "atrium", name: "Atrium", account: null }));
    expect(await screen.findByRole("heading", { name: "Continue to Atrium" })).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it.each(["/login?oidc=abc", "/login?oidc=abc&choose=1"])(
    "says it is over, with no form, when Ward answers 400 (%s)",
    async (url) => {
      open(answer(400, {}), url);
      expect(await screen.findByRole("heading", { name: OVER })).toBeTruthy();
      expect(screen.getByText("Go back to the app and choose “Sign in with Ward” again.")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Your account" }).getAttribute("href")).toBe("/account");
      expect(screen.queryByLabelText("Password")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it.each([
    ["a 502", answer(502, {})],
    ["no answer", () => Promise.reject(new TypeError("offline"))],
  ])("keeps the form after %s", async (_, client) => {
    open(client);
    expect(await screen.findByLabelText("Password")).toBeTruthy();
    expect(heading()).toBe("Sign in");
  });

  it("asks for no password before Ward has said whether the sign-in is over", () => {
    open(() => new Promise<Response>(() => {}));
    expect(screen.getByText("One moment.")).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("shows the form without the app's name when Ward never answers", { timeout: 8_000 }, async () => {
    const silent = (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("timed out", "TimeoutError"));
        });
      });
    open(silent as () => Promise<Response>);
    expect(await screen.findByLabelText("Password", {}, { timeout: 6_000 })).toBeTruthy();
    expect(heading()).toBe("Sign in");
  });
});

describe("a page the Back button brought back", () => {
  function show(persisted: boolean) {
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    open(answer(200, {}), "/login");
    const password = screen.getByLabelText<HTMLInputElement>("Password");
    fireEvent.change(password, { target: { value: "typed-before" } });
    fireEvent(window, new PageTransitionEvent("pageshow", { persisted }));
    return { reload, password };
  }

  it("loads again and drops the password", () => {
    const { reload, password } = show(true);
    expect(reload).toHaveBeenCalledOnce();
    expect(password.value).toBe("");
  });

  it("is left alone on a first load", () => {
    const { reload, password } = show(false);
    expect(reload).not.toHaveBeenCalled();
    expect(password.value).toBe("typed-before");
  });
});
