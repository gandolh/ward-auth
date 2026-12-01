import { describe, expect, it } from "vitest";

import { onceByKey } from "./once.js";

describe("onceByKey", () => {
  it("runs the operation once for a repeated key and shares the result", async () => {
    let calls = 0;
    const spend = onceByKey(async (token: string) => {
      calls += 1;
      if (calls > 1) throw new Error("invalid_token");
      return `verified:${token}`;
    });

    const first = await spend("abc");
    const second = await spend("abc");

    expect(calls).toBe(1);
    expect(first).toBe("verified:abc");
    expect(second).toBe(first);
  });

  it("shares one in-flight promise between simultaneous callers", async () => {
    let calls = 0;
    const spend = onceByKey(async (token: string) => {
      calls += 1;
      await Promise.resolve();
      return token.toUpperCase();
    });

    const [a, b] = await Promise.all([spend("t"), spend("t")]);
    expect(calls).toBe(1);
    expect(a).toBe("T");
    expect(b).toBe("T");
  });

  it("memoises a failure, so a spent token is not retried", async () => {
    let calls = 0;
    const spend = onceByKey(async (_token: string) => {
      calls += 1;
      throw new Error("invalid_token");
    });

    await expect(spend("x")).rejects.toThrow("invalid_token");
    await expect(spend("x")).rejects.toThrow("invalid_token");
    expect(calls).toBe(1);
  });

  it("treats a different key as a different operation", async () => {
    const seen: string[] = [];
    const spend = onceByKey(async (token: string) => {
      seen.push(token);
      return token;
    });

    await spend("one");
    await spend("two");
    await spend("one");

    expect(seen).toEqual(["one", "two"]);
  });
});
