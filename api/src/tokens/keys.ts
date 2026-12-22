import { readFile, stat } from "node:fs/promises";
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { basename, dirname, extname, join } from "node:path";
import { calculateJwkThumbprint } from "jose";
import type { JSONWebKeySet, JWK } from "jose";
import { REFRESH_TOKEN_TTL_SECONDS } from "../auth/cookie.js";
import { ACCESS_TOKEN_ALG, SIGNING_KEY_CURVE } from "./claims.js";

export class SigningKeyError extends Error {
  override readonly name = "SigningKeyError";

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
  }
}

export interface WardSigningKey {
  /**
   * RFC 7638 JWK thumbprint of the public key, base64url. Derived from the key
   * material itself, so it is stable across restarts, identical in every
   * process that loads the same file, and impossible to get out of sync with
   * the key it names. A counter or a timestamp would have none of those
   * properties.
   */
  readonly kid: string;
  readonly privateKey: KeyObject;
  readonly publicJwk: JWK;
}

export interface WardKeySet {
  readonly current: WardSigningKey;
  readonly previous?: WardSigningKey;
  readonly jwks: JSONWebKeySet;
}

export function previousSigningKeyPath(currentPath: string): string {
  const ext = extname(currentPath);
  const stem = basename(currentPath, ext);
  return join(dirname(currentPath), `${stem}.previous${ext}`);
}

const PUBLIC_JWK_PARAMETERS = ["kty", "crv", "x", "alg", "use", "kid"] as const;

function assertPublicJwk(jwk: Record<string, unknown>): void {
  for (const key of Object.keys(jwk)) {
    if (!(PUBLIC_JWK_PARAMETERS as readonly string[]).includes(key)) {
      throw new SigningKeyError(
        `refusing to publish a JWK carrying an unexpected parameter "${key}" — only ` +
          `${PUBLIC_JWK_PARAMETERS.join(", ")} may ever appear in Ward's JWKS`,
      );
    }
  }
  if (jwk["kty"] !== "OKP" || jwk["crv"] !== SIGNING_KEY_CURVE) {
    throw new SigningKeyError(
      `refusing to publish a JWK that is not a public ${SIGNING_KEY_CURVE} key ` +
        `(got kty=${String(jwk["kty"])}, crv=${String(jwk["crv"])})`,
    );
  }
  if (typeof jwk["x"] !== "string" || jwk["x"].length === 0) {
    throw new SigningKeyError("refusing to publish a JWK with no public key parameter");
  }
}

async function toSigningKey(pem: string, path: string, label: string): Promise<WardSigningKey> {
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(pem);
  } catch (cause) {
    throw new SigningKeyError(
      `${label} at ${path} is not a readable private key. Ward signs with a PKCS#8 ` +
        `Ed25519 private key in PEM form ("-----BEGIN PRIVATE KEY-----"). ` +
        `Create one with: npm run keygen`,
      { cause },
    );
  }

  if (privateKey.asymmetricKeyType !== "ed25519") {
    throw new SigningKeyError(
      `${label} at ${path} is a ${privateKey.asymmetricKeyType ?? "non-asymmetric"} key, but ` +
        `Ward signs with ${SIGNING_KEY_CURVE} only (EdDSA — see wiki/decisions-tokens.md, ` +
        `"Only Ward can sign"). Replace the file with an Ed25519 key: npm run keygen`,
    );
  }

  const exported = createPublicKey(privateKey).export({ format: "jwk" }) as Record<string, unknown>;

  const kid = await calculateJwkThumbprint({
    kty: "OKP",
    crv: String(exported["crv"]),
    x: String(exported["x"]),
  });

  const publicJwk: Record<string, unknown> = {
    kty: exported["kty"],
    crv: exported["crv"],
    x: exported["x"],
    alg: ACCESS_TOKEN_ALG,
    use: "sig",
    kid,
  };
  assertPublicJwk(publicJwk);

  return Object.freeze({ kid, privateKey, publicJwk: Object.freeze(publicJwk) });
}

async function readKeyFile(path: string, label: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new SigningKeyError(
        `${label} not found at ${path}.\n\n` +
          `Ward refuses to start without one, and never generates one for you — a key that\n` +
          `appears on restart invalidates every access token in the estate and reads as an\n` +
          `outage. Create it once, deliberately:\n\n` +
          `    npm run keygen\n\n` +
          `The file is gitignored. Back it up somewhere that is not this repository.`,
        { cause },
      );
    }
    if (code === "EACCES" || code === "EPERM") {
      throw new SigningKeyError(
        `${label} at ${path} exists but cannot be read by this process (${code}). ` +
          `The key should be mode 0600 and owned by the user Ward runs as.`,
        { cause },
      );
    }
    if (code === "EISDIR") {
      throw new SigningKeyError(`${label} path ${path} is a directory, not a key file. Check WARD_SIGNING_KEY_PATH.`, {
        cause,
      });
    }
    throw new SigningKeyError(`${label} at ${path} could not be read.`, { cause });
  }
}

async function warnIfKeyFileIsTooOpen(path: string, label: string): Promise<void> {
  let mode: number;
  try {
    mode = (await stat(path)).mode & 0o777;
  } catch {
    return;
  }
  if ((mode & 0o077) === 0) return;

  const octal = `0${mode.toString(8).padStart(3, "0")}`;
  console.warn(
    `WARNING: ${label} at ${path} is mode ${octal} — it is readable and/or writable by ` +
      `accounts other than the one Ward runs as. Anyone who can read it can mint access ` +
      `tokens for any subject in the estate, indistinguishable from Ward's own. Fix it with: ` +
      `chmod 600 ${path}`,
  );
}

export async function loadKeySet(currentPath: string): Promise<WardKeySet> {
  const current = await toSigningKey(
    await readKeyFile(currentPath, "Ward's signing key"),
    currentPath,
    "Ward's signing key",
  );
  await warnIfKeyFileIsTooOpen(currentPath, "Ward's signing key");

  const previousPath = previousSigningKeyPath(currentPath);
  let previous: WardSigningKey | undefined;
  try {
    previous = await toSigningKey(await readFile(previousPath, "utf8"), previousPath, "Ward's previous signing key");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      if (err instanceof SigningKeyError) throw err;
      throw new SigningKeyError(
        `Ward's previous signing key at ${previousPath} exists but could not be read. ` +
          `Remove it to publish only the current key, or fix its permissions.`,
        { cause: err },
      );
    }
  }

  if (previous && previous.kid === current.kid) {
    throw new SigningKeyError(
      `Ward's previous signing key at ${previousPath} is the same key as the current one ` +
        `(kid ${current.kid}). Publishing it twice would make every JWKS lookup ambiguous. ` +
        `Delete it, or complete the rotation with a genuinely new current key.`,
    );
  }

  if (previous) {
    await warnIfKeyFileIsTooOpen(previousPath, "Ward's previous signing key");
    console.warn(
      `WARNING: Ward is trusting a SECOND signing key from ${previousPath} (kid ` +
        `${previous.kid}). It is published in the JWKS and every verifier in the estate ` +
        `accepts tokens signed by it — a key is trusted here because of its filename and ` +
        `nothing else. This is correct only during a rotation. Empty the slot once the ` +
        `rotation is complete: ${REFRESH_TOKEN_TTL_SECONDS / 86_400} days after the switchover ` +
        `no app session still holds an ID token it signed, so \`rm ${previousPath}\` and ` +
        `restart. A leaked key is removed at once. Leaving it in place means permanently ` +
        `trusting two keys.`,
    );
  }

  const keys = previous ? [current.publicJwk, previous.publicJwk] : [current.publicJwk];
  const jwks: JSONWebKeySet = Object.freeze({ keys: Object.freeze(keys) as JWK[] });

  return Object.freeze({ current, previous, jwks });
}
