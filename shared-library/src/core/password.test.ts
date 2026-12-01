import { describe, expect, it } from "vitest";

import {
  DUMMY_STORED_HASH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PasswordPolicyError,
  hashPassword,
  passwordPolicyError,
  spendDummyHash,
  verifyPassword,
} from "./password.js";

describe("passwordPolicyError", () => {
  it("names the same codes hashPassword throws, without hashing", () => {
    expect(passwordPolicyError("a".repeat(MIN_PASSWORD_LENGTH - 1))?.code).toBe("password_too_short");
    expect(passwordPolicyError("a".repeat(MAX_PASSWORD_LENGTH + 1))?.code).toBe("password_too_long");
    expect(passwordPolicyError("a".repeat(MIN_PASSWORD_LENGTH))).toBeUndefined();
  });
});

describe("hashPassword", () => {
  it("stores saltHex:hashHex and nothing else", async () => {
    const stored = await hashPassword("correct horse battery");

    const parts = stored.split(":");
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(parts[1]).toMatch(/^[0-9a-f]{128}$/);
  });

  it("salts per password, so the same password hashes to two different values", async () => {
    const a = await hashPassword("correct horse battery");
    const b = await hashPassword("correct horse battery");

    expect(a).not.toBe(b);
    expect(a.split(":")[0]).not.toBe(b.split(":")[0]);
    expect(a.split(":")[1]).not.toBe(b.split(":")[1]);

    expect(await verifyPassword("correct horse battery", a)).toBe(true);
    expect(await verifyPassword("correct horse battery", b)).toBe(true);
  });

  it("refuses a password shorter than the minimum", async () => {
    const short = "a".repeat(MIN_PASSWORD_LENGTH - 1);

    await expect(hashPassword(short)).rejects.toThrow(PasswordPolicyError);
    await expect(hashPassword(short)).rejects.toMatchObject({ code: "password_too_short" });
  });

  it("accepts exactly the minimum length", async () => {
    const stored = await hashPassword("a".repeat(MIN_PASSWORD_LENGTH));
    expect(await verifyPassword("a".repeat(MIN_PASSWORD_LENGTH), stored)).toBe(true);
  });

  it("refuses an absurdly long password rather than hashing it", async () => {
    await expect(hashPassword("a".repeat(MAX_PASSWORD_LENGTH + 1))).rejects.toMatchObject({
      code: "password_too_long",
    });
  });
});

describe("verifyPassword", () => {
  it("accepts the right password and rejects a wrong one", async () => {
    const stored = await hashPassword("hunter2hunter2");

    expect(await verifyPassword("hunter2hunter2", stored)).toBe(true);
    expect(await verifyPassword("hunter2hunter3", stored)).toBe(false);
    expect(await verifyPassword("", stored)).toBe(false);
  });

  it("is case- and whitespace-sensitive", async () => {
    const stored = await hashPassword("Hunter Two");

    expect(await verifyPassword("hunter two", stored)).toBe(false);
    expect(await verifyPassword("Hunter Two ", stored)).toBe(false);
    expect(await verifyPassword("Hunter Two", stored)).toBe(true);
  });

  it("rejects rather than throws on a stored value it did not produce", async () => {
    for (const junk of [
      "scrypt$not-a-real-hash$alice",
      "",
      ":",
      "deadbeef",
      "deadbeef:",
      ":deadbeef",
      "deadbeef:deadbeef:deadbeef",
      "zz:zz",
      "deadbeef:notevenhex",
    ]) {
      expect(await verifyPassword("anything at all", junk)).toBe(false);
    }
  });

  it("does NOT accept every password when the stored value parses to empty buffers", async () => {
    expect(await verifyPassword("literally anything", "z:z")).toBe(false);
    expect(await verifyPassword("", "z:z")).toBe(false);
  });

  it("rejects a digest of the wrong length", async () => {
    const stored = await hashPassword("hunter2hunter2");
    const [salt, hash] = stored.split(":") as [string, string];

    expect(await verifyPassword("hunter2hunter2", `${salt}:${hash.slice(0, 64)}`)).toBe(false);
  });
});

describe("spendDummyHash", () => {
  it("always returns false", async () => {
    expect(await spendDummyHash("anything")).toBe(false);
    expect(await spendDummyHash("")).toBe(false);
  });

  it("compares against a well-formed stored value, so the full KDF runs", async () => {
    const parts = DUMMY_STORED_HASH.split(":");
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(parts[1]).toMatch(/^[0-9a-f]{128}$/);

    const real = await hashPassword("a real password");
    expect(DUMMY_STORED_HASH.length).toBe(real.length);
  });

  it("costs about as much as a real verification", async () => {
    const stored = await hashPassword("a real password");

    await verifyPassword("wrong", stored);
    await spendDummyHash("wrong");

    const realStart = performance.now();
    await verifyPassword("wrong", stored);
    const real = performance.now() - realStart;

    const dummyStart = performance.now();
    await spendDummyHash("wrong");
    const dummy = performance.now() - dummyStart;

    expect(dummy).toBeGreaterThan(real / 4);
  });
});
