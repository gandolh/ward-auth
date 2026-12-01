import { describe, expect, it } from "vitest";

import { DEFAULT_NEXT, MAX_NEXT_LENGTH, loginUrlFor, resolveNext, type NextRejection } from "./next.js";

const ACCEPTED: ReadonlyArray<{ input: string; path: string; why: string }> = [
  { input: "/account", path: "/account", why: "the account page's own sign-in link" },
  {
    input: "/register?app=prm",
    path: "/register?app=prm",
    why: "a deep link keeps its query string",
  },
  {
    input: "/account#sessions",
    path: "/account#sessions",
    why: "a fragment survives; it never leaves the browser anyway",
  },
  {
    input: "/register?app=prm&from=mail",
    path: "/register?app=prm&from=mail",
    why: "an ampersand is not a delimiter once the value is decoded",
  },
  {
    input: "/account/a%20b",
    path: "/account/a%20b",
    why: "an encoded space is fine; a raw one is not",
  },
  {
    input: "/console/x/../../account",
    path: "/account",
    why: "traversal between Ward's pages collapses and stays on one of them",
  },
  { input: "/console", path: "/console", why: "the console is one of Ward's pages" },
  { input: "/console/accounts", path: "/console/accounts", why: "and so is a page inside it" },
  { input: "/verify?token=abc", path: "/verify?token=abc", why: "the confirmation page" },
];

const REJECTED: ReadonlyArray<{ input: string | null | undefined; reason: NextRejection }> = [
  { input: null, reason: "absent" },
  { input: undefined, reason: "absent" },
  { input: "", reason: "absent" },

  { input: "https://evil.example", reason: "not_absolute_path" },
  { input: "https://evil.example/account", reason: "not_absolute_path" },
  { input: "http://evil.example", reason: "not_absolute_path" },
  { input: "HTTPS://EVIL.EXAMPLE", reason: "not_absolute_path" },
  { input: "https://ward.gandolh.ro/account", reason: "not_absolute_path" },
  { input: "javascript:alert(1)", reason: "not_absolute_path" },
  { input: "data:text/html,<script>alert(1)</script>", reason: "not_absolute_path" },
  { input: "//evil.example", reason: "protocol_relative" },
  { input: "///evil.example", reason: "protocol_relative" },
  { input: "//evil.example/account", reason: "protocol_relative" },

  { input: "\\\\evil.example", reason: "backslash" },
  { input: "/\\evil.example", reason: "backslash" },
  { input: "/\\/evil.example", reason: "backslash" },
  { input: "\\/\\/evil.example", reason: "backslash" },
  { input: "/account\\..\\..\\evil", reason: "backslash" },
  { input: "/%5Cevil.example", reason: "backslash" },
  { input: "/%5c%5cevil.example", reason: "backslash" },
  { input: "/%255Cevil.example", reason: "backslash" },

  { input: "/\t/evil.example", reason: "control_or_space" },
  { input: "/\n/evil.example", reason: "control_or_space" },
  { input: "/\r/evil.example", reason: "control_or_space" },
  { input: "\t//evil.example", reason: "control_or_space" },
  { input: " //evil.example", reason: "control_or_space" },
  { input: " /account", reason: "control_or_space" },
  { input: "/account ", reason: "control_or_space" },
  { input: "/account\u0000", reason: "control_or_space" },
  { input: "/account\u007f", reason: "control_or_space" },
  { input: "/account\u00a0evil", reason: "control_or_space" },
  { input: "/\u2028/evil.example", reason: "control_or_space" },
  { input: "/\ufeff/evil.example", reason: "control_or_space" },
  { input: "/%09//evil.example", reason: "control_or_space" },
  { input: "/%0a//evil.example", reason: "control_or_space" },
  { input: "/%00", reason: "control_or_space" },

  { input: "%2f%2fevil.example", reason: "not_absolute_path" },
  { input: "/%2f%2fevil.example", reason: "protocol_relative" },
  { input: "/%2F/evil.example", reason: "protocol_relative" },
  { input: "/%252f%252fevil.example", reason: "protocol_relative" },

  { input: "/account/%", reason: "undecodable" },
  { input: "/account/%zz", reason: "undecodable" },
  { input: "/account/%e0%a4%a", reason: "undecodable" },

  { input: "/", reason: "not_a_ward_page" },
  { input: "/ward", reason: "not_a_ward_page" },
  { input: "/ward/account", reason: "not_a_ward_page" },
  { input: "/atrium/", reason: "not_a_ward_page" },
  { input: "/prm/map?lat=45.7&lng=21.2", reason: "not_a_ward_page" },
  { input: "/account/..", reason: "not_a_ward_page" },
  { input: "/accountX", reason: "not_a_ward_page" },
  { input: "/Account", reason: "not_a_ward_page" },
  { input: "/evil", reason: "not_a_ward_page" },
  { input: "/account.evil.example/", reason: "not_a_ward_page" },
  { input: "/ａccount", reason: "not_a_ward_page" },
  { input: "/@evil.example", reason: "not_a_ward_page" },
  { input: "/account/../../evil", reason: "not_a_ward_page" },
  { input: "/account/%2e%2e/%2e%2e/evil", reason: "not_a_ward_page" },
  { input: "/account/../evil", reason: "not_a_ward_page" },
  { input: "/ward-api/session", reason: "not_a_ward_page" },
  { input: "/ward-api/console/accounts", reason: "not_a_ward_page" },

  { input: "/login", reason: "sign_in_loop" },
  { input: "/login?next=/account", reason: "sign_in_loop" },
  { input: "/account/../login", reason: "sign_in_loop" },

  { input: `/account/${"a".repeat(MAX_NEXT_LENGTH)}`, reason: "too_long" },
];

describe("resolveNext", () => {
  describe("accepts a path that names one of Ward's own pages", () => {
    for (const row of ACCEPTED) {
      it(`${JSON.stringify(row.input)} — ${row.why}`, () => {
        const decision = resolveNext(row.input);
        expect(decision.accepted).toBe(true);
        expect(decision.path).toBe(row.path);
      });
    }
  });

  describe("refuses everything else, and lands on the default", () => {
    for (const row of REJECTED) {
      it(`${JSON.stringify(row.input)} → ${row.reason}`, () => {
        const decision = resolveNext(row.input);
        expect(decision.accepted).toBe(false);
        expect(decision.path).toBe(DEFAULT_NEXT);
        if (!decision.accepted) expect(decision.reason).toBe(row.reason);
      });
    }
  });

  it("never returns anything but the default for a refusal", () => {
    for (const row of REJECTED) {
      expect(resolveNext(row.input).path).toBe(DEFAULT_NEXT);
    }
  });

  it("is idempotent over its own output", () => {
    for (const row of ACCEPTED) {
      const once = resolveNext(row.input);
      expect(once.accepted).toBe(true);
      const twice = resolveNext(once.path);
      expect(twice.accepted).toBe(true);
      expect(twice.path).toBe(once.path);
    }
  });

  it("accepts a value of exactly the maximum length", () => {
    const filler = "a".repeat(MAX_NEXT_LENGTH - "/account/".length);
    const value = `/account/${filler}`;
    expect(value.length).toBe(MAX_NEXT_LENGTH);
    expect(resolveNext(value).accepted).toBe(true);
  });
});

describe("loginUrlFor", () => {
  it("encodes the destination so a query string survives", () => {
    const url = loginUrlFor("/register?app=prm&from=mail");
    expect(url).toBe("/login?next=%2Fregister%3Fapp%3Dprm%26from%3Dmail");
    const round = new URL(url, "https://ward.invalid").searchParams.get("next");
    expect(resolveNext(round)).toMatchObject({
      accepted: true,
      path: "/register?app=prm&from=mail",
    });
  });
});
