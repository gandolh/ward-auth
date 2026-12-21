import { describe, expect, it } from "vitest";

import type { AuthError } from "./client.js";
import { authMessages } from "./messages.js";

const almanac = authMessages("Almanac");

const UNREACHABLE = "Almanac can't be reached. Check your connection and try again.";
const TOO_MANY = "Too many tries. Wait a few minutes, then try again.";

describe("waitText", () => {
  it.each([
    [0, "1 second"],
    [1, "1 second"],
    [1.2, "2 seconds"],
    [59, "59 seconds"],
    [89, "89 seconds"],
    [90, "2 minutes"],
    [600, "10 minutes"],
  ])("reads %s seconds as %s", (seconds, text) => {
    expect(almanac.waitText(seconds)).toBe(text);
  });
});

describe("loginMessage", () => {
  it.each([
    ["invalid_credentials", "Wrong username or password."],
    ["too_many_attempts", TOO_MANY],
    ["cross_site", "Open Almanac from its own address to sign in."],
    ["network", UNREACHABLE],
    ["unknown", "Couldn't sign in. Try again."],
    ["cancelled", "Couldn't sign in. Try again."],
  ])("says %s as the table does", (code, sentence) => {
    expect(almanac.loginMessage({ code })).toBe(sentence);
  });

  it("names the wait when the server gave one", () => {
    expect(almanac.loginMessage({ code: "too_many_attempts", retryAfterSeconds: 30 })).toBe(
      "Too many tries. Wait 30 seconds, then try again.",
    );
    expect(almanac.loginMessage({ code: "too_many_attempts", retryAfterSeconds: 600 })).toBe(
      "Too many tries. Wait 10 minutes, then try again.",
    );
  });
});

describe("wardSignInMessage", () => {
  it.each([
    [
      "access_denied",
      "Ward didn't let you in to Almanac. Sign in with your password, or ask the owner to allow Almanac for your account in Ward.",
    ],
    ["cancelled", "Sign-in cancelled."],
    ["ward_unavailable", "Ward isn't answering. Sign in with your password instead."],
    ["ward_misconfigured", "Sign in with Ward isn't set up right on this server. Sign in with your password."],
    ["invalid_callback", "That Ward sign-in expired. Try again."],
    ["network", UNREACHABLE],
    ["sign_in_failed", "Couldn't sign in with Ward. Try again, or sign in with your password."],
    ["some_later_code", "Couldn't sign in with Ward. Try again, or sign in with your password."],
  ])("says %s as the table does", (code, sentence) => {
    expect(almanac.wardSignInMessage({ code })).toBe(sentence);
  });
});

describe("sessionReasonMessage", () => {
  it.each([
    ["ward_unavailable", "Ward is unreachable right now, so your Ward sign-in has paused. Sign in with your password."],
    ["ward_session_ended", "Your Ward session ended. Sign in again."],
    ["ward_misconfigured", "Sign in with Ward isn't set up right on this server. Sign in with your password."],
  ])("says %s as the table does", (reason, sentence) => {
    expect(almanac.sessionReasonMessage(reason)).toBe(sentence);
  });

  it.each([undefined, "session_check_failed", "unauthorized"])("has nothing to say for %s", (reason) => {
    expect(almanac.sessionReasonMessage(reason)).toBeNull();
  });
});

describe("accountMessage", () => {
  it.each([
    ["invalid_credentials", "That isn't your current password."],
    ["username_taken", "That username is taken, or looks too much like one that is. Pick another."],
    ["invalid_username", "Use 1 to 256 characters for a username."],
    ["invalid_request", "Enter your current password."],
    ["password_too_short", "Use at least 8 characters."],
    ["password_too_long", "That password is too long. Use at most 1,024 characters."],
    ["too_many_attempts", TOO_MANY],
    ["already_linked", "A Ward account is already linked."],
    ["ward_account_in_use", "That Ward account is linked to another Almanac user."],
    ["ward_account_mismatch", "That was a different Ward account. Use the one you linked."],
    ["access_denied", "Ward didn't let you in to Almanac. Allow Almanac for your account in Ward, then try again."],
    ["cancelled", "Sign-in cancelled."],
    ["invalid_callback", "That Ward sign-in expired. Try again."],
    ["ward_unavailable", "Ward isn't answering right now. Try again later."],
    ["ward_misconfigured", "Ward isn't set up right on this server. Check the WARD_OIDC settings."],
    ["no_local_password", "Set your Almanac password first (Change password), so you can still sign in without Ward."],
    ["not_linked", "No Ward account is linked."],
    ["reauthentication_required", "Confirm it's you with Ward first, then set the password."],
    ["unauthorized", "Your session ended. Sign in again."],
    ["network", UNREACHABLE],
    ["forbidden", "That didn't work. Try again."],
    ["unknown", "That didn't work. Try again."],
  ])("says %s as the table does", (code, sentence) => {
    expect(almanac.accountMessage({ code })).toBe(sentence);
  });

  it("names the wait when the server gave one", () => {
    expect(almanac.accountMessage({ code: "too_many_attempts", retryAfterSeconds: 89 })).toBe(
      "Too many tries. Wait 89 seconds, then try again.",
    );
  });
});

describe("the app's name", () => {
  const orangery = authMessages("Orangery");

  it("goes in every sentence that names the app", () => {
    const network: AuthError = { code: "network" };
    expect(orangery.loginMessage(network)).toBe("Orangery can't be reached. Check your connection and try again.");
    expect(orangery.loginMessage({ code: "cross_site" })).toBe("Open Orangery from its own address to sign in.");
    expect(orangery.wardSignInMessage({ code: "access_denied" })).toBe(
      "Ward didn't let you in to Orangery. Sign in with your password, or ask the owner to allow Orangery for your account in Ward.",
    );
    expect(orangery.accountMessage({ code: "ward_account_in_use" })).toBe(
      "That Ward account is linked to another Orangery user.",
    );
    expect(orangery.accountMessage({ code: "access_denied" })).toBe(
      "Ward didn't let you in to Orangery. Allow Orangery for your account in Ward, then try again.",
    );
    expect(orangery.accountMessage({ code: "no_local_password" })).toBe(
      "Set your Orangery password first (Change password), so you can still sign in without Ward.",
    );
  });

  it("works on functions taken out of the set", () => {
    const { wardSignInMessage, accountMessage } = orangery;
    expect(wardSignInMessage({ code: "network" })).toBe(
      "Orangery can't be reached. Check your connection and try again.",
    );
    expect(accountMessage({ code: "too_many_attempts", retryAfterSeconds: 90 })).toBe(
      "Too many tries. Wait 2 minutes, then try again.",
    );
  });
});
