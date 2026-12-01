import { describe, expect, it } from "vitest";

import { formatWait } from "./wait.js";

describe("formatWait", () => {
  const rows: ReadonlyArray<[number, string]> = [
    [0, "0 s"],
    [1, "1 s"],
    [59, "59 s"],
    [60, "1 min"],
    [61, "1 min 1 s"],
    [95, "1 min 35 s"],
    [120, "2 min"],
    [299, "4 min 59 s"],
    [300, "5 min"],
    [4.2, "5 s"],
    [59.1, "1 min"],
    [-1, "0 s"],
    [-3600, "0 s"],
  ];

  for (const [seconds, expected] of rows) {
    it(`${String(seconds)} → ${expected}`, () => {
      expect(formatWait(seconds)).toBe(expected);
    });
  }
});
