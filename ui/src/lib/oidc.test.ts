import { describe, expect, it } from "vitest";

import {
  interactionAbortUrl,
  interactionContinueUrl,
  interactionResumeUrl,
  oidcInteraction,
  parseClient,
} from "./oidc.js";

describe("oidcInteraction", () => {
  it("accepts a nanoid-shaped id", () => {
    expect(oidcInteraction("nVAL-ym1voHX184OIc1qmiwaE47gY3P7tPqJbwbtTVK")).toBe(
      "nVAL-ym1voHX184OIc1qmiwaE47gY3P7tPqJbwbtTVK",
    );
  });

  it.each([
    null,
    undefined,
    "",
    "../../evil",
    "abc/def",
    "https://evil.example",
    "//evil.example",
    "abc?x=1",
    "abc%2Fdef",
    "a".repeat(65),
    "abc def",
  ])("refuses %j", (raw) => {
    expect(oidcInteraction(raw)).toBeUndefined();
  });

  it("builds the resume, continue and abort URLs under Ward's API", () => {
    expect(interactionResumeUrl("abc")).toBe("/ward-api/refresh/oidc/abc");
    expect(interactionContinueUrl("abc")).toBe("/ward-api/refresh/oidc/abc/continue");
    expect(interactionAbortUrl("abc")).toBe("/ward-api/refresh/oidc/abc/abort");
  });
});

describe("parseClient", () => {
  it("reads the client endpoint's body and nothing else", () => {
    expect(parseClient({ clientId: "atrium", name: "Atrium", account: null })).toEqual({
      clientId: "atrium",
      name: "Atrium",
      account: null,
    });
    expect(parseClient({ clientId: "atrium", name: "Atrium", account: "ana" })).toEqual({
      clientId: "atrium",
      name: "Atrium",
      account: "ana",
    });
    expect(parseClient({ clientId: "atrium", name: "Atrium" })?.account).toBeNull();
    expect(parseClient({ clientId: "atrium", name: "Atrium", account: 7 })?.account).toBeNull();
    expect(parseClient({ clientId: "atrium" })).toBeUndefined();
    expect(parseClient({ clientId: "atrium", name: "" })).toBeUndefined();
    expect(parseClient(null)).toBeUndefined();
    expect(parseClient("Atrium")).toBeUndefined();
  });
});
