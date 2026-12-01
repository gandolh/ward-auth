import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

const KEY_BYTES = 64;

const SALT_BYTES = 16;

/**
 * The shortest password the library will hash.
 *
 * Enforced at **hash** time, not at verify time — `verifyPassword` deliberately
 * has no length rule at all. A short submitted password cannot match any stored
 * hash anyway, so checking its length on the login path would only buy a
 * different error message while adding a branch that runs before the KDF.
 */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * The longest password the library will accept, in UTF-16 code units.
 *
 * scrypt's cost is dominated by `N` rather than by the input length, so this is
 * not about the KDF: it is about not copying a multi-megabyte request body into
 * a Buffer on an unauthenticated endpoint. 1024 is far past any real password
 * and far short of anything that costs measurable memory.
 */
export const MAX_PASSWORD_LENGTH = 1024;

/** Thrown by `hashPassword` for input that must never reach the database. */
export class PasswordPolicyError extends Error {
  /** A stable machine-readable code, so a route need not match on the message. */
  readonly code: "password_too_short" | "password_too_long";

  constructor(code: "password_too_short" | "password_too_long", message: string) {
    super(message);
    this.name = "PasswordPolicyError";
    this.code = code;
  }
}

/**
 * The policy error `hashPassword` would throw for `password`, without paying
 * for a hash. A password-change route checks the *new* password with this
 * before it spends a KDF verifying the current one.
 */
export function passwordPolicyError(password: string): PasswordPolicyError | undefined {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return new PasswordPolicyError("password_too_short", `password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return new PasswordPolicyError("password_too_long", `password must be at most ${MAX_PASSWORD_LENGTH} characters`);
  }
  return undefined;
}

/**
 * Hash a password for storage. Returns `saltHex:hashHex`.
 *
 * Throws `PasswordPolicyError` outside `MIN_PASSWORD_LENGTH ..
 * MAX_PASSWORD_LENGTH`. Registration, password change and the seed helper are
 * the callers; each surfaces `error.code` rather than the message.
 *
 * The salt is fresh per call, which is why the same password hashed twice gives
 * two different values — and why a stolen app database cannot be attacked with one
 * precomputed table across every account at once.
 */
export async function hashPassword(password: string): Promise<string> {
  const policy = passwordPolicyError(password);
  if (policy !== undefined) throw policy;

  const salt = randomBytes(SALT_BYTES);
  const derived = await derive(password, salt);
  return `${salt.toString("hex")}:${derived.toString("hex")}`;
}

/**
 * Verify a password against a stored `saltHex:hashHex` value.
 *
 * **Always runs scrypt**, including when `stored` is not a value this module
 * produced — a fixture hash, a hand-edited row, a value from some future
 * versioned format. An unparseable stored value returns `false` after paying
 * the same cost as a real comparison, so "this account's hash is malformed" is
 * not something an attacker can time.
 *
 * Never throws for bad input. A login route wants an answer, not an exception
 * whose stack trace it then has to keep out of the log.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseStored(stored);

  const salt = parsed?.salt ?? randomBytes(SALT_BYTES);
  const expected = parsed?.hash ?? Buffer.alloc(KEY_BYTES);

  const actual = await derive(password, salt);

  if (actual.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(actual, expected) && parsed !== undefined;
}

/**
 * A stored-format value that no password matches, with a fresh random salt.
 *
 * Exported so a test can assert *structurally* that the unknown-username path
 * spends a hash, rather than relying on a wall-clock measurement.
 */
export const DUMMY_STORED_HASH: string = `${randomBytes(SALT_BYTES).toString("hex")}:${"00".repeat(KEY_BYTES)}`;

/**
 * Spend a hash on a password that has no account to compare it against, and
 * return `false`.
 *
 * This is the whole defence against account enumeration by timing, and Ward
 * does the same thing. Without it, `POST /login` answers in under a millisecond
 * for a username that does not exist and in ~50 ms for one that does — which
 * means anyone with a wordlist can enumerate an app's accounts from the
 * response time alone, with no error message to go on and nothing in the logs
 * that looks unusual.
 *
 * It derives a key over the *submitted* password with a random salt and then
 * fails a `timingSafeEqual` against a digest of the correct length, so the work
 * is byte-for-byte the work a real verification does.
 *
 * The return type is the literal `false` so a call site cannot accidentally
 * treat it as a credential check that might succeed.
 */
export async function spendDummyHash(password: string): Promise<false> {
  await verifyPassword(password, DUMMY_STORED_HASH);
  return false;
}

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  return scrypt(password, salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
}

interface ParsedHash {
  salt: Buffer;
  hash: Buffer;
}

function parseStored(stored: string): ParsedHash | undefined {
  const parts = stored.split(":");
  if (parts.length !== 2) return undefined;

  const [saltHex, hashHex] = parts as [string, string];
  const salt = fromHex(saltHex);
  const hash = fromHex(hashHex);
  if (salt === undefined || hash === undefined) return undefined;
  if (salt.length === 0 || hash.length !== KEY_BYTES) return undefined;

  return { salt, hash };
}

function fromHex(value: string): Buffer | undefined {
  const buffer = Buffer.from(value, "hex");
  return buffer.length * 2 === value.length ? buffer : undefined;
}
