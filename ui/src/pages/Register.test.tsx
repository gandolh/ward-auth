// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Register } from "./Register.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a sign-up that gets no answer", () => {
  it("says the account may exist already, and to try signing in first", async () => {
    vi.stubGlobal("fetch", (url: string) =>
      url === "/ward-api/apps"
        ? Promise.resolve(new Response(JSON.stringify([{ slug: "atrium", name: "Atrium" }])))
        : Promise.reject(new TypeError("Failed to fetch")),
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

    expect(
      await screen.findByText(
        "Ward didn't answer, so the account may exist already. Try signing in with it before you make another.",
      ),
    ).toBeTruthy();
  });
});
