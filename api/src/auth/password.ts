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

export const MIN_PASSWORD_LENGTH = 8;

export const MAX_PASSWORD_LENGTH = 1024;

export class PasswordPolicyError extends Error {
  readonly code: "password_too_short" | "password_too_long";

  constructor(code: "password_too_short" | "password_too_long", message: string) {
    super(message);
    this.name = "PasswordPolicyError";
    this.code = code;
  }
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new PasswordPolicyError("password_too_short", `password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new PasswordPolicyError("password_too_long", `password must be at most ${MAX_PASSWORD_LENGTH} characters`);
  }

  const salt = randomBytes(SALT_BYTES);
  const derived = await derive(password, salt);
  return `${salt.toString("hex")}:${derived.toString("hex")}`;
}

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

export const DUMMY_STORED_HASH: string = `${randomBytes(SALT_BYTES).toString("hex")}:${"00".repeat(KEY_BYTES)}`;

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
