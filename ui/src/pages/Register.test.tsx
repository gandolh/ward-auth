// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Register } from "./Register.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function joinAtrium(signUp: () => Promise<Response>): Promise<void> {
  vi.stubGlobal("fetch", (url: string) =>
    url === "/ward-api/apps"
      ? Promise.resolve(new Response(JSON.stringify([{ slug: "atrium", name: "Atrium" }])))
      : signUp(),
  );
  render(
    <MemoryRouter initialEntries={["/register?app=atrium"]}>
      <Register />
    </MemoryRouter>,
  );

  for (const [label, value] of [
    ["Username", "alice"],
    ["Email", "alice@example.com"],
    ["Password", "a-long-password"],
  ] as const) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(await screen.findByRole("button", { name: "Join Atrium" }));
}

describe("a sign-up that gets no answer", () => {
  it("says the account may exist already, and to try signing in first", async () => {
    await joinAtrium(() => Promise.reject(new TypeError("Failed to fetch")));

    expect(
      await screen.findByText(
        "Ward didn't answer, so the account may exist already. Try signing in with it before you make another.",
      ),
    ).toBeTruthy();
  });
});

describe("a sign-up whose confirmation email didn't go to a mail server", () => {
  it("says that the email didn't go out, and names no link that was sent", async () => {
    await joinAtrium(() =>
      Promise.resolve(
        Response.json(
          {
            subject: "0123456789abcdef0123456789abcdef",
            username: "alice",
            email: "alice@example.com",
            emailVerified: false,
            app: "atrium",
            role: "user",
            verificationSent: false,
            verificationExpiresAt: "2026-12-25T10:00:00.000Z",
          },
          { status: 201 },
        ),
      ),
    );

    expect(await screen.findByRole("heading", { name: "Account created" })).toBeTruthy();
    expect(screen.getByText(/the confirmation email didn't go out/)).toBeTruthy();
    expect(screen.queryByText(/We've sent/)).toBeNull();
  });
});
