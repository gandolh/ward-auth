import { createHash } from "node:crypto";
import { isIP } from "node:net";

export const LOCKOUT_MAX_FAILURES = 5;

export const LOCKOUT_WINDOW_SECONDS = 15 * 60;

export const LOCKOUT_MAX_ENTRIES = 10_000;

export const LOCKOUT_MAX_ACCOUNTS_PER_ADDRESS = 32;

export const LOCKOUT_AMBIGUOUS_ADDRESS_WARN_INTERVAL_SECONDS = 5 * 60;

export type LockoutSurface = "login" | "console" | "register" | "account_password";

export interface LockoutTarget {
  surface: LockoutSurface;
  address: string;
  account?: string;
}

export interface LockoutDecision {
  allowed: boolean;
  retryAfterSeconds?: number;
}

export interface LockoutAttempt {
  fail(account?: string): void;
  succeed(account?: string): void;
  release(): void;
}

export type LockoutGate = { allowed: true; attempt: LockoutAttempt } | { allowed: false; retryAfterSeconds: number };

interface Entry {
  failures: number;
  expiresAt: number;
  byAccount: Map<string, number>;
}

const entries = new Map<string, Entry>();

const inFlight = new Map<string, number>();

let lastAmbiguousWarnAt = 0;

let lastIgnoredForwardedWarnAt = 0;

function bucketKey(target: LockoutTarget): string {
  return `${target.surface}\u0000${addressGroup(target.address)}`;
}

function addressGroup(address: string): string {
  const bytes = addressBytes(address);
  if (bytes === undefined) return address;

  const ipv4 = bytes.length === 4 ? bytes : mappedIpv4(bytes);
  if (ipv4 !== undefined) return ipv4.join(".");

  return `${formatBytes(bytes.slice(0, 8))}::/64`;
}

function accountKey(target: LockoutTarget): string {
  if (target.account === undefined) return "*";
  const digest = createHash("sha256").update(target.account).digest().subarray(0, 16);
  return `a:${digest.toString("base64url")}`;
}

const OVERFLOW_ACCOUNT_KEY = "+";

export function checkLockout(target: LockoutTarget): LockoutDecision {
  const now = Date.now();
  const key = bucketKey(target);
  let entry = entries.get(key);

  if (entry !== undefined && entry.expiresAt <= now) {
    entries.delete(key);
    entry = undefined;
  }

  const failures = entry?.failures ?? 0;
  if (failures + (inFlight.get(key) ?? 0) < LOCKOUT_MAX_FAILURES) {
    return { allowed: true };
  }

  if (entry === undefined || failures < LOCKOUT_MAX_FAILURES) {
    return { allowed: false, retryAfterSeconds: 1 };
  }

  const retryAfterSeconds = Math.max(1, Math.ceil((entry.expiresAt - now) / 1000));
  return { allowed: false, retryAfterSeconds };
}

export function reserveAttempt(target: LockoutTarget): LockoutGate {
  const decision = checkLockout(target);
  if (!decision.allowed) return { allowed: false, retryAfterSeconds: decision.retryAfterSeconds ?? 1 };

  const key = bucketKey(target);
  inFlight.set(key, (inFlight.get(key) ?? 0) + 1);

  const { surface, address } = target;
  const withAccount = (account: string | undefined): LockoutTarget =>
    account === undefined ? { surface, address } : { surface, address, account };

  let open = true;
  const end = (): boolean => {
    if (!open) return false;
    open = false;
    const remaining = (inFlight.get(key) ?? 0) - 1;
    if (remaining > 0) inFlight.set(key, remaining);
    else inFlight.delete(key);
    return true;
  };

  return {
    allowed: true,
    attempt: {
      fail: (account) => {
        if (end()) recordFailure(withAccount(account));
      },
      succeed: (account) => {
        if (end()) clearFailures(withAccount(account));
      },
      release: () => {
        end();
      },
    },
  };
}

export function recordFailure(target: LockoutTarget): void {
  const now = Date.now();
  const key = bucketKey(target);
  const existing = entries.get(key);

  if (existing !== undefined && existing.expiresAt > now) {
    attribute(existing, accountKey(target));
    existing.failures += 1;
    existing.expiresAt = now + LOCKOUT_WINDOW_SECONDS * 1000;

    entries.delete(key);
    entries.set(key, existing);
    return;
  }

  entries.delete(key);
  makeRoom(now);
  entries.set(key, {
    failures: 1,
    expiresAt: now + LOCKOUT_WINDOW_SECONDS * 1000,
    byAccount: new Map([[accountKey(target), 1]]),
  });
}

function attribute(entry: Entry, account: string): void {
  const existing = entry.byAccount.get(account);
  if (existing !== undefined) {
    entry.byAccount.set(account, existing + 1);
    return;
  }

  if (entry.byAccount.size >= LOCKOUT_MAX_ACCOUNTS_PER_ADDRESS) {
    entry.byAccount.set(OVERFLOW_ACCOUNT_KEY, (entry.byAccount.get(OVERFLOW_ACCOUNT_KEY) ?? 0) + 1);
    return;
  }

  entry.byAccount.set(account, 1);
}

export function clearFailures(target: LockoutTarget): void {
  const now = Date.now();
  const key = bucketKey(target);
  const entry = entries.get(key);

  if (entry === undefined) return;
  if (entry.expiresAt <= now) {
    entries.delete(key);
    return;
  }

  const account = accountKey(target);
  const attributable = entry.byAccount.get(account) ?? 0;
  entry.byAccount.delete(account);
  entry.failures -= attributable;

  if (entry.failures <= 0) entries.delete(key);
}

export function resetLockoutForTests(): void {
  entries.clear();
  inFlight.clear();
  lastAmbiguousWarnAt = 0;
  lastIgnoredForwardedWarnAt = 0;
}

export function lockoutEntryCountForTests(): number {
  return entries.size;
}

export function lockoutStoredKeyLengthForTests(): number {
  let total = 0;
  for (const [key, entry] of entries) {
    total += key.length;
    for (const account of entry.byAccount.keys()) total += account.length;
  }
  return total;
}

function makeRoom(now: number): void {
  if (entries.size < LOCKOUT_MAX_ENTRIES) return;

  for (const [key, entry] of entries) {
    if (entry.expiresAt <= now) entries.delete(key);
  }

  while (entries.size >= LOCKOUT_MAX_ENTRIES) {
    const oldest = entries.keys().next();
    if (oldest.done === true) break;
    entries.delete(oldest.value);
  }
}

export interface TrustedProxyRange {
  readonly source: string;
  readonly bytes: readonly number[];
  readonly prefix: number;
}

export type TrustedProxies = readonly TrustedProxyRange[];

export interface LockoutKeyOptions {
  warn?: (detail: Record<string, unknown>, message: string) => void;
  trustedProxies?: TrustedProxies;
}

export function lockoutKeyFor(
  socketAddress: string | undefined | null,
  forwardedFor: string | string[] | undefined,
  options: LockoutKeyOptions = {},
): string {
  const peer = normaliseAddress(socketAddress);
  const forwarded = lastForwardedElement(forwardedFor);

  if (peer !== undefined && !isTrustedPeer(peer, options.trustedProxies ?? [])) {
    if (forwarded !== undefined) warnIgnoredForwarded(options.warn, peer);
    return peer;
  }

  if (forwarded !== undefined && isIP(forwarded) !== 0) {
    return forwarded;
  }

  const bucket = peer ?? "unknown";
  warnAmbiguousAddress(options.warn, peer, bucket);
  return bucket;
}

export function parseTrustedProxies(entries: string | readonly string[]): TrustedProxies {
  const list = typeof entries === "string" ? entries.split(",") : entries;
  const ranges: TrustedProxyRange[] = [];
  for (const raw of list) {
    const source = raw.trim();
    if (source.length === 0) continue;
    ranges.push(parseRange(source));
  }
  return ranges;
}

function parseRange(source: string): TrustedProxyRange {
  const refuse = (why: string): never => {
    throw new TypeError(`trusted proxy ${JSON.stringify(source)} ${why}`);
  };

  const parts = source.toLowerCase().split("/");
  if (parts.length > 2) refuse("has more than one '/'");
  const [address = "", prefixText] = parts;
  if (address.includes("%")) refuse("carries a zone id, which is not part of an address range");

  let bytes = addressBytes(address) ?? refuse("is not an IPv4 or IPv6 address or CIDR range");
  const width = bytes.length * 8;

  let prefix = width;
  if (prefixText !== undefined) {
    if (!/^\d{1,3}$/.test(prefixText) || Number(prefixText) > width) {
      refuse(`has a prefix outside /0–/${width}`);
    }
    prefix = Number(prefixText);
  }

  const mapped = mappedIpv4(bytes);
  if (mapped !== undefined) {
    if (prefix < 96) refuse("is an IPv4-mapped range shorter than /96");
    bytes = mapped;
    prefix -= 96;
  }

  if (prefix === 0) {
    refuse("trusts every address, which would let any client choose its own lockout bucket");
  }

  const network = maskBytes(bytes, prefix);
  if (network.some((byte, index) => byte !== bytes[index])) {
    refuse(`has bits set past /${prefix}; the network is ${formatBytes(network)}/${prefix}`);
  }

  return { source, bytes, prefix };
}

const LOOPBACK: TrustedProxies = parseTrustedProxies(["127.0.0.0/8", "::1"]);

function isTrustedPeer(peer: string, trusted: TrustedProxies): boolean {
  const parsed = addressBytes(peer);
  if (parsed === undefined) return false;
  const bytes = mappedIpv4(parsed) ?? parsed;
  return LOOPBACK.some((range) => inRange(bytes, range)) || trusted.some((range) => inRange(bytes, range));
}

function inRange(bytes: readonly number[], range: TrustedProxyRange): boolean {
  if (bytes.length !== range.bytes.length) return false;
  const masked = maskBytes(bytes, range.prefix);
  return masked.every((byte, index) => byte === range.bytes[index]);
}

function maskBytes(bytes: readonly number[], prefix: number): number[] {
  return bytes.map((byte, index) => {
    const bits = Math.min(8, Math.max(0, prefix - index * 8));
    return byte & ((0xff << (8 - bits)) & 0xff);
  });
}

function addressBytes(address: string): number[] | undefined {
  const family = isIP(address);
  if (family === 4) return address.split(".").map(Number);
  if (family !== 6 || address.includes("%")) return undefined;

  let text = address;
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (tail !== null) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }

  const [head = "", rest] = text.split("::");
  const headGroups = head === "" ? [] : head.split(":");
  const restGroups = rest === undefined || rest === "" ? [] : rest.split(":");
  const zeros = rest === undefined ? 0 : 8 - headGroups.length - restGroups.length;
  const groups = [...headGroups, ...Array<string>(zeros).fill("0"), ...restGroups];

  return groups.flatMap((group) => {
    const value = parseInt(group, 16);
    return [value >> 8, value & 0xff];
  });
}

function mappedIpv4(bytes: readonly number[]): number[] | undefined {
  if (bytes.length !== 16) return undefined;
  const isMapped = bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  return isMapped ? bytes.slice(12) : undefined;
}

function formatBytes(bytes: readonly number[]): string {
  if (bytes.length === 4) return bytes.join(".");
  const groups: string[] = [];
  for (let index = 0; index < bytes.length; index += 2) {
    groups.push((((bytes[index] ?? 0) << 8) | (bytes[index + 1] ?? 0)).toString(16));
  }
  return groups.join(":");
}

function warnAmbiguousAddress(warn: LockoutKeyOptions["warn"], peer: string | undefined, bucket: string): void {
  if (warn === undefined) return;

  const now = Date.now();
  if (now - lastAmbiguousWarnAt < LOCKOUT_AMBIGUOUS_ADDRESS_WARN_INTERVAL_SECONDS * 1000) {
    return;
  }
  lastAmbiguousWarnAt = now;

  warn(
    { peer: peer ?? null, bucket },
    "no client address available for the login lockout: the peer is loopback or a trusted " +
      "proxy (or unreported) and no X-Forwarded-For address arrived, so every caller now shares one " +
      "failure counter and five failures anywhere will answer 429 to everybody. Check that " +
      "Caddy sets X-Forwarded-For and that nothing proxies in front of it.",
  );
}

function warnIgnoredForwarded(warn: LockoutKeyOptions["warn"], peer: string): void {
  if (warn === undefined) return;

  const now = Date.now();
  if (now - lastIgnoredForwardedWarnAt < LOCKOUT_AMBIGUOUS_ADDRESS_WARN_INTERVAL_SECONDS * 1000) {
    return;
  }
  lastIgnoredForwardedWarnAt = now;

  warn(
    { peer },
    "X-Forwarded-For ignored for the login lockout: the peer is not loopback and not in " +
      "WARD_TRUSTED_PROXIES, so the lockout keys on the peer itself. If the peer is the " +
      "reverse proxy, every caller now shares one failure counter and five failures anywhere " +
      "will answer 429 to everybody; add the proxy's network to WARD_TRUSTED_PROXIES.",
  );
}

function lastForwardedElement(forwardedFor: string | string[] | undefined): string | undefined {
  if (forwardedFor === undefined) return undefined;

  const flat = Array.isArray(forwardedFor) ? forwardedFor.join(",") : forwardedFor;
  const parts = flat
    .split(",")
    .map((part) => normaliseAddress(part))
    .filter((part): part is string => part !== undefined);

  return parts.length > 0 ? parts[parts.length - 1] : undefined;
}

function normaliseAddress(address: string | undefined | null): string | undefined {
  if (address === undefined || address === null) return undefined;

  let value = address.trim().toLowerCase();
  if (value.length === 0) return undefined;

  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
  if (bracketed?.[1] !== undefined) value = bracketed[1];

  const percent = value.indexOf("%");
  if (percent !== -1) value = value.slice(0, percent);

  const bytes = addressBytes(value);
  const mapped = bytes === undefined ? undefined : mappedIpv4(bytes);
  if (mapped !== undefined) value = mapped.join(".");

  return value.length > 0 ? value : undefined;
}
