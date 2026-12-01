import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LOCKOUT_AMBIGUOUS_ADDRESS_WARN_INTERVAL_SECONDS,
  LOCKOUT_MAX_ACCOUNTS_PER_ADDRESS,
  LOCKOUT_MAX_ENTRIES,
  LOCKOUT_MAX_FAILURES,
  LOCKOUT_WINDOW_SECONDS,
  createLockout,
  lockoutKeyFor,
  lockoutStoredKeyLengthForTests,
  parseTrustedProxies,
  resetLockoutWarningForTests,
  type Lockout,
  type LockoutAttempt,
  type LockoutTarget,
} from "./lockout.js";
import { foldUsername } from "./identifiers.js";

function login(address: string, account?: string): LockoutTarget {
  return account === undefined ? { surface: "login", address } : { surface: "login", address, account };
}

function register_(address: string): LockoutTarget {
  return { surface: "register", address };
}

let lockout: Lockout;

beforeEach(() => {
  lockout = createLockout({ now: () => Date.now() });
  resetLockoutWarningForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("checkLockout / recordFailure", () => {
  it("allows an address it has never seen", () => {
    expect(lockout.check(login("203.0.113.9"))).toEqual({ allowed: true });
  });

  it("allows the first five failures and refuses the sixth attempt", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      expect(lockout.check(login("203.0.113.9")).allowed).toBe(true);
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }

    const decision = lockout.check(login("203.0.113.9"));
    expect(decision.allowed).toBe(false);
    expect(decision.retryAfterSeconds).toBeGreaterThan(0);
    expect(decision.retryAfterSeconds).toBeLessThanOrEqual(LOCKOUT_WINDOW_SECONDS);
  });

  it("sets retryAfterSeconds only when it refuses", () => {
    expect(lockout.check(login("203.0.113.9")).retryAfterSeconds).toBeUndefined();
    lockout.recordFailure(login("203.0.113.9", "alice"));
    expect(lockout.check(login("203.0.113.9")).retryAfterSeconds).toBeUndefined();
  });

  it("counts each address separately", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }

    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
    expect(lockout.check(login("198.51.100.4")).allowed).toBe(true);
  });

  it("checkLockout does not itself count as an attempt", () => {
    for (let i = 0; i < 20; i += 1) lockout.check(login("203.0.113.9"));
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(true);
  });

  it("decides on the address alone, whatever accounts the guesses named", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      lockout.recordFailure(login("203.0.113.9", `victim-${i}`));
    }

    expect(lockout.check(login("203.0.113.9", "someone-else")).allowed).toBe(false);
  });
});

describe("reserveAttempt", () => {
  function reserve(target: LockoutTarget): LockoutAttempt {
    const gate = lockout.reserveAttempt(target);
    if (!gate.allowed) throw new Error(`refused ${target.address}`);
    return gate.attempt;
  }

  it("counts attempts in flight against the same five as recorded failures", () => {
    const held = Array.from({ length: LOCKOUT_MAX_FAILURES }, () => reserve(login("203.0.113.9")));

    expect(lockout.reserveAttempt(login("203.0.113.9"))).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
    expect(lockout.check(login("198.51.100.4")).allowed).toBe(true);
    expect(lockout.check(register_("203.0.113.9")).allowed).toBe(true);

    for (const attempt of held) attempt.fail("alice");

    const refused = lockout.reserveAttempt(login("203.0.113.9"));
    expect(refused.allowed).toBe(false);
    expect(refused.allowed === false && refused.retryAfterSeconds).toBeGreaterThan(LOCKOUT_WINDOW_SECONDS - 5);
  });

  it("frees the slot of an attempt released without a verdict, and counts nothing", () => {
    for (let i = 0; i < 20; i += 1) reserve(login("203.0.113.9")).release();

    expect(lockout.size()).toBe(0);
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) reserve(login("203.0.113.9")).fail("alice");
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });

  it("forgives only the proved account's failures on success, and frees the slot", () => {
    reserve(login("203.0.113.9")).fail("alice");
    for (let i = 0; i < LOCKOUT_MAX_FAILURES - 2; i += 1) reserve(login("203.0.113.9")).fail("bob");
    reserve(login("203.0.113.9")).succeed("alice");

    reserve(login("203.0.113.9")).fail("bob");
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(true);
    reserve(login("203.0.113.9")).fail("bob");
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });

  it("ends an attempt once: a second end, or a release after a verdict, does nothing", () => {
    const failed = reserve(login("203.0.113.9"));
    failed.fail("alice");
    failed.fail("alice");
    failed.release();

    const succeeded = reserve(login("203.0.113.9"));
    succeeded.succeed("carol");
    succeeded.release();

    for (let i = 0; i < LOCKOUT_MAX_FAILURES - 1; i += 1) reserve(login("203.0.113.9")).fail("alice");
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });

  it("takes no place under the entry cap and does not slide the window while in flight", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00Z"));

    lockout.recordFailure(login("203.0.113.9", "alice"));
    const recordedAt = Date.now();
    expect(lockout.size()).toBe(1);

    vi.setSystemTime(recordedAt + (LOCKOUT_WINDOW_SECONDS - 10) * 1000);
    const pending = reserve(login("203.0.113.9"));
    reserve(login("198.51.100.4")).release();
    expect(lockout.size()).toBe(1);

    vi.setSystemTime(recordedAt + LOCKOUT_WINDOW_SECONDS * 1000 + 1);
    pending.release();
    for (let i = 0; i < LOCKOUT_MAX_FAILURES - 1; i += 1) lockout.recordFailure(login("203.0.113.9", "alice"));
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(true);
  });

  it("keeps each lockout's slots its own", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) reserve(login("203.0.113.9"));
    expect(createLockout().check(login("203.0.113.9")).allowed).toBe(true);
  });
});

describe("clearFailures", () => {
  it("forgives the counter, so four typos then a success is not a near-lockout", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES - 1; i += 1) {
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }
    lockout.clearFailures(login("203.0.113.9", "alice"));

    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      expect(lockout.check(login("203.0.113.9")).allowed).toBe(true);
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });

  it("forgives only the account that authenticated, never the guesses aimed elsewhere", () => {
    for (let i = 0; i < 4; i += 1) lockout.recordFailure(login("203.0.113.9", "victim"));

    lockout.clearFailures(login("203.0.113.9", "attacker"));

    lockout.recordFailure(login("203.0.113.9", "victim"));
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });

  it("subtracts one account's share and leaves the rest of the budget spent", () => {
    lockout.recordFailure(login("203.0.113.9", "victim"));
    lockout.recordFailure(login("203.0.113.9", "victim"));
    lockout.recordFailure(login("203.0.113.9", "alice"));

    lockout.clearFailures(login("203.0.113.9", "alice"));

    for (let i = 0; i < 3; i += 1) {
      expect(lockout.check(login("203.0.113.9")).allowed).toBe(true);
      lockout.recordFailure(login("203.0.113.9", "victim"));
    }
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });

  it("drops the entry entirely once nothing is left attributed to it", () => {
    lockout.recordFailure(login("203.0.113.9", "alice"));
    lockout.recordFailure(login("203.0.113.9", "alice"));
    expect(lockout.size()).toBe(1);

    lockout.clearFailures(login("203.0.113.9", "alice"));
    expect(lockout.size()).toBe(0);
  });

  it("never forgives the overflow past the per-address account cap", () => {
    for (let i = 0; i < LOCKOUT_MAX_ACCOUNTS_PER_ADDRESS + 5; i += 1) {
      lockout.recordFailure(login("203.0.113.9", `guess-${i}`));
    }

    for (let i = 0; i < LOCKOUT_MAX_ACCOUNTS_PER_ADDRESS + 5; i += 1) {
      lockout.clearFailures(login("203.0.113.9", `guess-${i}`));
    }

    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });
});

describe("per-surface budgets", () => {
  it("exhausting /login leaves /register untouched", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES + 1; i += 1) {
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }

    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
    expect(lockout.check(register_("203.0.113.9"))).toEqual({ allowed: true });
  });

  it("exhausting /register leaves /login untouched", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES + 1; i += 1) {
      lockout.recordFailure(register_("203.0.113.9"));
    }

    expect(lockout.check(register_("203.0.113.9")).allowed).toBe(false);
    expect(lockout.check(login("203.0.113.9"))).toEqual({ allowed: true });
  });

  it("clearing one surface does not clear the other", () => {
    for (let i = 0; i < 3; i += 1) lockout.recordFailure(register_("203.0.113.9"));
    for (let i = 0; i < 3; i += 1) lockout.recordFailure(login("203.0.113.9", "alice"));

    lockout.clearFailures(login("203.0.113.9", "alice"));

    for (let i = 0; i < 2; i += 1) {
      expect(lockout.check(register_("203.0.113.9")).allowed).toBe(true);
      lockout.recordFailure(register_("203.0.113.9"));
    }
    expect(lockout.check(register_("203.0.113.9")).allowed).toBe(false);
  });

  it("counts the two surfaces as two entries, not one", () => {
    lockout.recordFailure(login("203.0.113.9", "alice"));
    lockout.recordFailure(register_("203.0.113.9"));
    expect(lockout.size()).toBe(2);
  });

  it("gives /password its own budget in both directions", () => {
    const selfService = (address: string, account?: string): LockoutTarget =>
      account === undefined
        ? { surface: "change_password", address }
        : { surface: "change_password", address, account };

    for (let i = 0; i < LOCKOUT_MAX_FAILURES + 1; i += 1) {
      lockout.recordFailure(selfService("203.0.113.9", "alice"));
    }

    expect(lockout.check(selfService("203.0.113.9")).allowed).toBe(false);
    expect(lockout.check(login("203.0.113.9"))).toEqual({ allowed: true });
    expect(lockout.check(register_("203.0.113.9"))).toEqual({ allowed: true });

    lockout = createLockout({ now: () => Date.now() });
    for (let i = 0; i < LOCKOUT_MAX_FAILURES + 1; i += 1) {
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
    expect(lockout.check(selfService("203.0.113.9"))).toEqual({ allowed: true });
  });
});

describe("expiry", () => {
  it("forgets a counter once the window has passed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00Z"));

    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);

    vi.setSystemTime(new Date(Date.now() + (LOCKOUT_WINDOW_SECONDS + 1) * 1000));
    expect(lockout.check(login("203.0.113.9"))).toEqual({ allowed: true });
    expect(lockout.size()).toBe(0);
  });

  it("slides the window forward on each failure", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00Z"));

    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }

    vi.setSystemTime(new Date(Date.now() + (LOCKOUT_WINDOW_SECONDS - 10) * 1000));
    lockout.recordFailure(login("203.0.113.9", "alice"));

    vi.setSystemTime(new Date(Date.now() + 20 * 1000));
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });
});

describe("the cap", () => {
  it("never exceeds LOCKOUT_MAX_ENTRIES, because an uncapped map is the DoS", () => {
    for (let i = 0; i < LOCKOUT_MAX_ENTRIES + 500; i += 1) {
      lockout.recordFailure(login(`10.0.${Math.floor(i / 256)}.${i % 256}`, "alice"));
    }

    expect(lockout.size()).toBeLessThanOrEqual(LOCKOUT_MAX_ENTRIES);
  });

  it("evicts the oldest entries first, so a recent locked-out address survives a flood", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      lockout.recordFailure(login("203.0.113.9", "alice"));
    }
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);

    for (let i = 0; i < LOCKOUT_MAX_ENTRIES - 10; i += 1) {
      lockout.recordFailure(login(`10.0.${Math.floor(i / 256)}.${i % 256}`, "alice"));
    }

    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
  });

  it("evicts least recently FAILED, so a still-failing address is not the first to go", () => {
    const attacker = "198.51.100.7";

    lockout.recordFailure(login(attacker, "alice"));

    for (let i = 0; i < LOCKOUT_MAX_ENTRIES - 50; i += 1) {
      lockout.recordFailure(login(`10.1.${Math.floor(i / 256)}.${i % 256}`, "alice"));
    }

    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      lockout.recordFailure(login(attacker, "alice"));
    }
    expect(lockout.check(login(attacker)).allowed).toBe(false);

    for (let i = 0; i < 200; i += 1) {
      lockout.recordFailure(login(`10.2.${Math.floor(i / 256)}.${i % 256}`, "alice"));
    }

    expect(lockout.size()).toBeLessThanOrEqual(LOCKOUT_MAX_ENTRIES);
    expect(lockout.check(login(attacker)).allowed).toBe(false);
  });
});

describe("the byte bound", () => {
  const SUBMITTED_MAX = 256;
  const ACCOUNT_KEY_LENGTH = 24;
  const COUNTER_KEY_MAX = 40;

  function longName(last: string): string {
    return foldUsername(`${"ﷺ".repeat(SUBMITTED_MAX - 1)}${last}`);
  }

  it("stores a fixed-length key per account, however long the folded name", () => {
    expect(longName("a").length).toBeGreaterThan(SUBMITTED_MAX * 17);

    const addresses = Array.from({ length: 100 }, (_, i) => `198.51.${Math.floor(i / 256)}.${i % 256}`);
    for (const address of addresses) {
      for (const last of ["a", "b", "c", "d", "e"]) lockout.recordFailure(login(address, longName(last)));
    }

    const counterKeys = addresses.reduce((sum, address) => sum + "login\u0000".length + address.length, 0);
    const accountKeys = addresses.length * LOCKOUT_MAX_FAILURES * ACCOUNT_KEY_LENGTH;
    expect(lockoutStoredKeyLengthForTests(lockout)).toBe(counterKeys + accountKeys);
    expect(lockoutStoredKeyLengthForTests(lockout)).toBeLessThanOrEqual(
      addresses.length * (COUNTER_KEY_MAX + LOCKOUT_MAX_FAILURES * ACCOUNT_KEY_LENGTH),
    );
  });

  it("keeps the longest counter key within the bound the cap comment works from", () => {
    const widest = lockoutKeyFor("127.0.0.1", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff");
    lockout.recordFailure({ surface: "change_password", address: widest });
    expect(lockoutStoredKeyLengthForTests(lockout)).toBe(COUNTER_KEY_MAX + 1);
  });

  it("keeps two long names that differ only at the end as two accounts", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES - 1; i += 1) {
      lockout.recordFailure(login("203.0.113.9", longName("a")));
    }

    lockout.clearFailures(login("203.0.113.9", longName("b")));
    lockout.recordFailure(login("203.0.113.9", longName("a")));
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);

    lockout.clearFailures(login("203.0.113.9", longName("a")));
    expect(lockout.check(login("203.0.113.9")).allowed).toBe(true);
    expect(lockout.size()).toBe(0);
  });
});

describe("lockoutKeyFor", () => {
  it("uses the last X-Forwarded-For element when the peer is loopback", () => {
    expect(lockoutKeyFor("127.0.0.1", "1.2.3.4, 203.0.113.9")).toBe("203.0.113.9");
    expect(lockoutKeyFor("::1", "203.0.113.9")).toBe("203.0.113.9");
    expect(lockoutKeyFor("127.0.0.1", ["1.2.3.4", "203.0.113.9"])).toBe("203.0.113.9");
  });

  it("ignores X-Forwarded-For entirely when the peer is not loopback", () => {
    expect(lockoutKeyFor("203.0.113.9", "10.0.0.1")).toBe("203.0.113.9");
  });

  it("falls back to the peer when there is no forwarding header", () => {
    expect(lockoutKeyFor("127.0.0.1", undefined)).toBe("127.0.0.1");
    expect(lockoutKeyFor("127.0.0.1", "")).toBe("127.0.0.1");
    expect(lockoutKeyFor("127.0.0.1", " , ")).toBe("127.0.0.1");
  });

  it("treats an IPv4-mapped address as the same address", () => {
    expect(lockoutKeyFor("127.0.0.1", "::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(lockoutKeyFor("::ffff:203.0.113.9", undefined)).toBe("203.0.113.9");
  });

  it("unwraps the hex spelling of an IPv4-mapped address too", () => {
    expect(lockoutKeyFor("127.0.0.1", "::ffff:cb00:7109")).toBe("203.0.113.9");
    expect(lockoutKeyFor("127.0.0.1", "[::FFFF:CB00:7109]:4711")).toBe("203.0.113.9");
    expect(lockoutKeyFor("::ffff:cb00:7109", undefined)).toBe("203.0.113.9");
    expect(lockoutKeyFor("127.0.0.1", "::ffff:203.0.113.9%eth0")).toBe("203.0.113.9");
  });

  it("returns an IPv6 client's full address, not its /64", () => {
    expect(lockoutKeyFor("127.0.0.1", "2001:db8:1:2::a")).toBe("2001:db8:1:2::a");
    expect(lockoutKeyFor("2001:db8:1:2::a", undefined)).toBe("2001:db8:1:2::a");
  });

  it("normalises brackets, ports and IPv6 zone ids", () => {
    expect(lockoutKeyFor("127.0.0.1", "[2001:db8::1]:4711")).toBe("2001:db8::1");
    expect(lockoutKeyFor("fe80::1%eth0", undefined)).toBe("fe80::1");
    expect(lockoutKeyFor("127.0.0.1", "  203.0.113.9  ")).toBe("203.0.113.9");
  });

  it("returns a single bucket rather than nothing when there is no address", () => {
    expect(lockoutKeyFor(undefined, undefined)).toBe("unknown");
    expect(lockoutKeyFor(null, undefined)).toBe("unknown");
  });
});

describe("the shared-bucket fallback is loud", () => {
  it("warns when the peer is loopback and no forwarded address arrived", () => {
    const warn = vi.fn();

    expect(lockoutKeyFor("127.0.0.1", undefined, { warn })).toBe("127.0.0.1");

    expect(warn).toHaveBeenCalledTimes(1);
    const [detail, message] = warn.mock.calls[0] as [Record<string, unknown>, string];
    expect(detail).toEqual({ peer: "127.0.0.1", bucket: "127.0.0.1" });
    expect(message).toContain("X-Forwarded-For");
    expect(message).toContain("429");
  });

  it("warns when there is no peer at all", () => {
    const warn = vi.fn();

    expect(lockoutKeyFor(undefined, undefined, { warn })).toBe("unknown");

    expect(warn).toHaveBeenCalledTimes(1);
    expect((warn.mock.calls[0] as [Record<string, unknown>, string])[0]).toEqual({
      peer: null,
      bucket: "unknown",
    });
  });

  it("does not warn when an address was derived", () => {
    const warn = vi.fn();

    lockoutKeyFor("127.0.0.1", "203.0.113.9", { warn });
    lockoutKeyFor("203.0.113.9", undefined, { warn });

    expect(warn).not.toHaveBeenCalled();
  });

  it("rate-limits itself, so the warning cannot become the flood", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T12:00:00Z"));
    resetLockoutWarningForTests();

    const warn = vi.fn();
    for (let i = 0; i < 100; i += 1) lockoutKeyFor("127.0.0.1", undefined, { warn });
    expect(warn).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(Date.now() + (LOCKOUT_AMBIGUOUS_ADDRESS_WARN_INTERVAL_SECONDS - 1) * 1000));
    lockoutKeyFor("127.0.0.1", undefined, { warn });
    expect(warn).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(Date.now() + 2_000));
    lockoutKeyFor("127.0.0.1", undefined, { warn });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("an IPv6 client's budget is its /64", () => {
  it("counts two addresses in one /64 against one budget, in any spelling", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      lockout.recordFailure(login("2001:db8:1:2::a", "alice"));
    }

    expect(lockout.check(login("2001:db8:1:2::a")).allowed).toBe(false);
    expect(lockout.check(login("2001:db8:1:2::b")).allowed).toBe(false);
    expect(lockout.check(login("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff")).allowed).toBe(false);
    expect(lockout.size()).toBe(1);

    expect(lockout.check(login("2001:db8:1:3::a")).allowed).toBe(true);
  });

  it("counts attempts in flight from one /64 together", () => {
    for (let i = 1; i <= LOCKOUT_MAX_FAILURES; i += 1) {
      expect(lockout.reserveAttempt(login(`2001:db8:1:2::${i}`)).allowed).toBe(true);
    }
    expect(lockout.reserveAttempt(login("2001:db8:1:2::6")).allowed).toBe(false);
    expect(lockout.reserveAttempt(login("2001:db8:1:3::6")).allowed).toBe(true);
  });

  it("forgives the proved account's failures from anywhere in the /64", () => {
    for (let i = 0; i < LOCKOUT_MAX_FAILURES - 1; i += 1) {
      lockout.recordFailure(login("2001:db8:1:2::a", "alice"));
    }
    lockout.clearFailures(login("2001:db8:1:2::b", "alice"));
    expect(lockout.size()).toBe(0);
  });

  it("keys a mapped address as the IPv4 address it carries, never as a /64", () => {
    const hex = lockoutKeyFor("127.0.0.1", "::ffff:cb00:7109");
    for (let i = 0; i < LOCKOUT_MAX_FAILURES; i += 1) {
      lockout.recordFailure(login(hex, "alice"));
    }

    expect(lockout.check(login("203.0.113.9")).allowed).toBe(false);
    expect(lockout.check(login("::ffff:203.0.113.9")).allowed).toBe(false);
    expect(lockout.check(login("203.0.113.10")).allowed).toBe(true);
    expect(lockout.check(login("::ffff:cb00:710a")).allowed).toBe(true);
  });

  it("checks a trusted peer on its full address, not its /64", () => {
    const proxy = { trustedProxies: parseTrustedProxies("2001:db8:1:2::1") };
    expect(lockoutKeyFor("2001:db8:1:2::1", "198.51.100.7", proxy)).toBe("198.51.100.7");
    expect(lockoutKeyFor("2001:db8:1:2::2", "198.51.100.7", proxy)).toBe("2001:db8:1:2::2");
  });
});

describe("trusted proxies", () => {
  const bridge = parseTrustedProxies("172.16.0.0/12");

  beforeEach(() => {
    resetLockoutWarningForTests();
  });

  it("honours the last element from loopback and from a trusted range", () => {
    expect(lockoutKeyFor("127.0.0.1", "198.51.100.7")).toBe("198.51.100.7");
    expect(lockoutKeyFor("127.8.9.10", "198.51.100.7")).toBe("198.51.100.7");
    expect(lockoutKeyFor("172.19.0.3", "198.51.100.7", { trustedProxies: bridge })).toBe("198.51.100.7");
    expect(
      lockoutKeyFor("2001:db8:1::9", "198.51.100.7", {
        trustedProxies: parseTrustedProxies(["2001:db8:1::/48"]),
      }),
    ).toBe("198.51.100.7");
  });

  it("ignores the header from a peer outside every trusted range", () => {
    expect(lockoutKeyFor("172.19.0.3", "198.51.100.7")).toBe("172.19.0.3");
    expect(lockoutKeyFor("172.32.0.1", "198.51.100.7", { trustedProxies: bridge })).toBe("172.32.0.1");
    expect(lockoutKeyFor("203.0.113.9", "198.51.100.7", { trustedProxies: bridge })).toBe("203.0.113.9");
  });

  it("never reads a spoofed first element, however many there are", () => {
    const key = (header: string) => lockoutKeyFor("172.19.0.3", header, { trustedProxies: bridge });
    expect(key("10.0.0.1, 198.51.100.7")).toBe("198.51.100.7");
    expect(key("10.0.0.1, 10.0.0.2, 10.0.0.3, 198.51.100.7")).toBe("198.51.100.7");
    expect(lockoutKeyFor("172.19.0.3", ["10.0.0.1", "198.51.100.7"], { trustedProxies: bridge })).toBe("198.51.100.7");
  });

  it("matches an IPv4-mapped IPv6 peer against IPv4 ranges", () => {
    expect(lockoutKeyFor("::ffff:172.19.0.3", "198.51.100.7", { trustedProxies: bridge })).toBe("198.51.100.7");
    expect(lockoutKeyFor("::ffff:ac13:3", "198.51.100.7", { trustedProxies: bridge })).toBe("198.51.100.7");
    expect(lockoutKeyFor("::ffff:127.0.0.1", "198.51.100.7")).toBe("198.51.100.7");
    const mapped = parseTrustedProxies("::ffff:172.16.0.0/108");
    expect(lockoutKeyFor("172.19.0.3", "198.51.100.7", { trustedProxies: mapped })).toBe("198.51.100.7");
  });

  it("gives six callers behind a trusted proxy six budgets", () => {
    const lockout = createLockout();
    for (let caller = 1; caller <= 6; caller += 1) {
      const address = lockoutKeyFor("172.19.0.3", `198.51.100.${caller}`, {
        trustedProxies: bridge,
      });
      lockout.recordFailure({ surface: "login", address, account: `user-${caller}` });
    }
    const seventh = lockoutKeyFor("172.19.0.3", "198.51.100.7", { trustedProxies: bridge });
    expect(lockout.check(login(seventh)).allowed).toBe(true);
    expect(lockout.size()).toBe(6);
  });

  it("keys a trusted peer on itself when the last forwarded element is not an address", () => {
    const warn = vi.fn();
    const key = (header: string | string[]) => lockoutKeyFor("172.19.0.3", header, { trustedProxies: bridge, warn });

    expect(key("not-an-ip")).toBe("172.19.0.3");
    expect(key("unknown")).toBe("172.19.0.3");
    expect(key("198.51.100.7:4711")).toBe("172.19.0.3");
    expect(key("2001:db8::1:2::3")).toBe("172.19.0.3");
    expect(key("198.51.100.7, not-an-ip")).toBe("172.19.0.3");
    expect(key(["198.51.100.7", "not-an-ip"])).toBe("172.19.0.3");
    expect(lockoutKeyFor("127.0.0.1", "198.51.100.7, not-an-ip")).toBe("127.0.0.1");

    expect(warn).toHaveBeenCalledTimes(1);
    expect((warn.mock.calls[0] as [Record<string, unknown>, string])[0]).toEqual({
      peer: "172.19.0.3",
      bucket: "172.19.0.3",
    });

    expect(key("[2001:db8::1]:4711")).toBe("2001:db8::1");
    expect(key("::ffff:198.51.100.7")).toBe("198.51.100.7");
  });

  it("still warns about any header from an untrusted peer, address or not", () => {
    const warn = vi.fn();
    expect(lockoutKeyFor("203.0.113.9", "not-an-ip", { warn })).toBe("203.0.113.9");
    expect(warn).toHaveBeenCalledTimes(1);
    expect((warn.mock.calls[0] as [Record<string, unknown>, string])[1]).toContain("AUTH_TRUSTED_PROXIES");
  });

  it("still fails closed, and loudly, when a trusted peer forwards nothing", () => {
    const warn = vi.fn();

    expect(lockoutKeyFor("172.19.0.3", undefined, { trustedProxies: bridge, warn })).toBe("172.19.0.3");

    expect(warn).toHaveBeenCalledTimes(1);
    const [detail, message] = warn.mock.calls[0] as [Record<string, unknown>, string];
    expect(detail).toEqual({ peer: "172.19.0.3", bucket: "172.19.0.3" });
    expect(message).toContain("X-Forwarded-For");
    expect(message).toContain("429");
  });

  it("warns, throttled, when a header from an untrusted peer is ignored", () => {
    const warn = vi.fn();

    for (let i = 0; i < 10; i += 1) lockoutKeyFor("172.19.0.3", "198.51.100.7", { warn });

    expect(warn).toHaveBeenCalledTimes(1);
    const [detail, message] = warn.mock.calls[0] as [Record<string, unknown>, string];
    expect(detail).toEqual({ peer: "172.19.0.3" });
    expect(message).toContain("AUTH_TRUSTED_PROXIES");
    expect(message).toContain("429");

    const quiet = vi.fn();
    resetLockoutWarningForTests();
    lockoutKeyFor("203.0.113.9", undefined, { warn: quiet });
    expect(quiet).not.toHaveBeenCalled();
  });
});

describe("parseTrustedProxies", () => {
  it("reads addresses and ranges, IPv4 and IPv6, from a list or a string", () => {
    const parsed = parseTrustedProxies(" 172.16.0.0/12 , 10.87.92.5,fd00::/8, ::1 ,,");
    expect(parsed.map((range) => [range.source, range.prefix])).toEqual([
      ["172.16.0.0/12", 12],
      ["10.87.92.5", 32],
      ["fd00::/8", 8],
      ["::1", 128],
    ]);
    expect(parseTrustedProxies(["192.168.0.0/16"])).toHaveLength(1);
    expect(parseTrustedProxies("")).toEqual([]);
    expect(parseTrustedProxies([])).toEqual([]);
  });

  it.each([
    ["not-an-address", "is not an IPv4 or IPv6 address"],
    ["172.16.0.0/33", "prefix outside /0–/32"],
    ["fd00::/129", "prefix outside /0–/128"],
    ["172.16.0.0/-1", "prefix outside"],
    ["172.16.0.0/", "prefix outside"],
    ["172.16.0.0/12/1", "more than one '/'"],
    ["300.1.2.3", "is not an IPv4 or IPv6 address"],
    ["172.16.0", "is not an IPv4 or IPv6 address"],
    ["172.19.0.3/16", "the network is 172.19.0.0/16"],
    ["0.0.0.0/0", "trusts every address"],
    ["::/0", "trusts every address"],
    ["fe80::1%eth0", "zone id"],
    ["::ffff:10.0.0.0/64", "IPv4-mapped range shorter than /96"],
  ])("refuses %j", (entry, why) => {
    expect(() => parseTrustedProxies(entry)).toThrow(TypeError);
    expect(() => parseTrustedProxies(`10.0.0.0/8, ${entry}`)).toThrow(why);
    expect(() => parseTrustedProxies(entry)).toThrow(JSON.stringify(entry));
  });
});
