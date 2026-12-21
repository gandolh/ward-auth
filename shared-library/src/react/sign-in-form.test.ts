// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { FormEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSignInForm, type SignInFormOptions } from "./sign-in-form.js";

interface PageInput {
  focus(): void;
}

interface Page {
  activeElement: unknown;
  body: { append(...nodes: PageInput[]): void; replaceChildren(): void };
  createElement(tag: "input"): PageInput;
}

function page(): Page {
  return (globalThis as unknown as { document: Page }).document;
}

function submitEvent(): FormEvent & { prevented: boolean } {
  const event = {
    prevented: false,
    preventDefault() {
      event.prevented = true;
    },
  };
  return event as unknown as FormEvent & { prevented: boolean };
}

function renderForm(initial: SignInFormOptions) {
  const hook = renderHook((options: SignInFormOptions) => useSignInForm(options), { initialProps: initial });
  const username = page().createElement("input");
  const password = page().createElement("input");
  page().body.append(username, password);
  hook.result.current.usernameRef.current = username;
  hook.result.current.passwordRef.current = password;
  return { ...hook, username, password };
}

function fill(form: ReturnType<typeof renderForm>, username: string, password: string): void {
  act(() => {
    form.result.current.setUsername(username);
    form.result.current.setPassword(password);
  });
}

async function submit(form: ReturnType<typeof renderForm>): Promise<FormEvent & { prevented: boolean }> {
  const event = submitEvent();
  await act(async () => {
    form.result.current.submit(event);
    await Promise.resolve();
  });
  return event;
}

afterEach(() => {
  cleanup();
  page().body.replaceChildren();
});

describe("useSignInForm", () => {
  it("marks and focuses an empty name, and sends nothing", async () => {
    const login = vi.fn(() => Promise.resolve(true));
    const form = renderForm({ pending: false, login });
    fill(form, "", "secret");
    form.password.focus();

    const event = await submit(form);

    expect(event.prevented).toBe(true);
    expect(form.result.current.missing).toBe("username");
    expect(page().activeElement).toBe(form.username);
    expect(login).not.toHaveBeenCalled();
  });

  it("takes a name of spaces as empty", async () => {
    const login = vi.fn(() => Promise.resolve(true));
    const form = renderForm({ pending: false, login });
    fill(form, "   ", "secret");

    await submit(form);

    expect(form.result.current.missing).toBe("username");
    expect(page().activeElement).toBe(form.username);
    expect(login).not.toHaveBeenCalled();
  });

  it("marks and focuses an empty password once the name is there", async () => {
    const login = vi.fn(() => Promise.resolve(true));
    const form = renderForm({ pending: false, login });
    fill(form, "alice", "");
    form.username.focus();

    await submit(form);

    expect(form.result.current.missing).toBe("password");
    expect(page().activeElement).toBe(form.password);
    expect(login).not.toHaveBeenCalled();
  });

  it("clears the mark when that field is typed in, and only then", async () => {
    const form = renderForm({ pending: false, login: () => Promise.resolve(true) });
    await submit(form);
    expect(form.result.current.missing).toBe("username");

    act(() => form.result.current.setPassword("secret"));
    expect(form.result.current.missing).toBe("username");

    act(() => form.result.current.setUsername("a"));
    expect(form.result.current.missing).toBeNull();
  });

  it("sends the trimmed name, then clears and focuses the password after a refusal", async () => {
    const login = vi.fn((_username: string, _password: string) => Promise.resolve(false));
    const onSignedIn = vi.fn();
    const form = renderForm({ pending: false, login, onSignedIn });
    fill(form, "  alice ", "wrong");
    form.username.focus();

    await submit(form);

    expect(login.mock.calls).toEqual([["alice", "wrong"]]);
    expect(form.result.current.password).toBe("");
    expect(form.result.current.username).toBe("  alice ");
    expect(form.result.current.missing).toBeNull();
    expect(page().activeElement).toBe(form.password);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("calls onSignedIn after a sign-in and keeps the fields", async () => {
    const onSignedIn = vi.fn();
    const form = renderForm({ pending: false, login: () => Promise.resolve(true), onSignedIn });
    fill(form, "alice", "secret");

    await submit(form);

    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(form.result.current.password).toBe("secret");
  });

  it("does nothing while a sign-in is pending", async () => {
    const login = vi.fn(() => Promise.resolve(true));
    const form = renderForm({ pending: false, login });
    form.rerender({ pending: true, login });

    const empty = await submit(form);
    fill(form, "alice", "secret");
    await submit(form);

    expect(empty.prevented).toBe(true);
    expect(form.result.current.missing).toBeNull();
    expect(login).not.toHaveBeenCalled();
  });

  it("sends nothing without a login, and still marks an empty field", async () => {
    const form = renderForm({ pending: false });
    fill(form, "alice", "secret");
    await submit(form);
    expect(form.result.current.missing).toBeNull();
    expect(form.result.current.password).toBe("secret");

    act(() => form.result.current.setPassword(""));
    await submit(form);
    expect(form.result.current.missing).toBe("password");
  });
});
