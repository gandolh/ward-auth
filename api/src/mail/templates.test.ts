import { describe, expect, it } from "vitest";

import {
  appNotificationMail,
  verificationLink,
  verificationMail,
  WARD_API_PREFIX,
  WARD_UI_VERIFY_PATH,
} from "./templates.js";

describe("verificationLink", () => {
  it("points at the UI verification screen, not at the API route", () => {
    const link = verificationLink("https://ward.gandolh.ro", "abc123");
    expect(link).toBe("https://ward.gandolh.ro/verify?token=abc123");
    expect(WARD_UI_VERIFY_PATH).toBe("/verify");
    expect(WARD_API_PREFIX).toBe("/ward-api");
    expect(link).not.toContain("/ward-api/");
  });

  it("percent-encodes the token", () => {
    expect(verificationLink("https://gandolh.ro", "a+b/c=")).toContain("token=a%2Bb%2Fc%3D");
  });
});

describe("verificationMail", () => {
  const mail = verificationMail({
    to: "alice@example.com",
    username: "Alice",
    appName: "Public Resource Map",
    link: "https://ward.gandolh.ro/verify?token=deadbeef",
    expiresInHours: 24,
  });

  it("names the app in the subject", () => {
    expect(mail.subject).toBe("Confirm your email address for Public Resource Map");
  });

  it("carries the link, the username and the expiry in a plain-text body", () => {
    expect(mail.to).toBe("alice@example.com");
    expect(mail.text).toContain("https://ward.gandolh.ro/verify?token=deadbeef");
    expect(mail.text).toContain("Alice");
    expect(mail.text).toContain("24 hours");
    expect(mail.text).not.toContain("<");
  });

  it("says the link is single-use, and that ignoring it is a complete response", () => {
    expect(mail.text).toContain("works once");
    expect(mail.text).toContain("you can ignore this message");
    expect(mail.text).toMatch(/^Sent by Ward, the sign-in service for /m);
    expect(mail.text).not.toContain("—");
  });

  it("agrees on singular and plural hours", () => {
    const one = verificationMail({
      to: "a@b.co",
      username: "a",
      appName: "x",
      link: "l",
      expiresInHours: 1,
    });
    expect(one.text).toContain("after 1 hour.");
  });
});

describe("appNotificationMail", () => {
  const mail = appNotificationMail({
    to: "alice@example.com",
    appName: "Public Resource Map",
    mailSubject: "Two new events",
    text: "Line one\r\nLine two\r\n\r\n",
  });

  it("names the app in the From name and the subject prefix", () => {
    expect(mail.to).toBe("alice@example.com");
    expect(mail.fromName).toBe("Public Resource Map via Ward");
    expect(mail.subject).toBe("[Public Resource Map] Two new events");
  });

  it("puts the app's text first, then a footer after a signature line", () => {
    expect(mail.text.startsWith("Line one\nLine two\n\n-- \n")).toBe(true);
    expect(mail.text).not.toContain("\r");
  });

  it("says which app sent it, why the person gets it, and that the app never saw the address", () => {
    const footer = mail.text.slice(mail.text.indexOf("-- \n"));
    expect(footer).toContain("Public Resource Map sent you this message through Ward");
    expect(footer).toContain("your account has access to Public Resource Map");
    expect(footer).toContain("this email address is confirmed on it");
    expect(footer).toContain("Public Resource Map does not see your email address.");
  });
});
