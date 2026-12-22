import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { chmod, mkdtemp, rm, stat, writeFile, copyFile } from "node:fs/promises";
import { generateKeyPairSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignJWT, decodeProtectedHeader } from "jose";

import { ACCESS_TOKEN_ALG, ACCESS_TOKEN_AUDIENCE, ACCESS_TOKEN_TTL_SECONDS } from "./claims.js";
import { loadKeySet, previousSigningKeyPath, SigningKeyError } from "./keys.js";
import { signAccessToken } from "./mint.js";
import { createJwksKeyStore, verifyAccessToken, AccessTokenVerificationError } from "./verify.js";
import { generateSigningKeyFile } from "./keygen.js";
import { newFamilyId } from "../db/refresh-tokens.js";
import type { WardKeySet } from "./keys.js";

const ISSUER = "https://gandolh.ro";

let dir: string;
let keySetA: WardKeySet;
let keySetB: WardKeySet;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-tokens-"));
  await generateSigningKeyFile(join(dir, "a.pem"));
  await generateSigningKeyFile(join(dir, "b.pem"));
  keySetA = await loadKeySet(join(dir, "a.pem"));
  keySetB = await loadKeySet(join(dir, "b.pem"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function mint(subject = "sub_01H8XABCDEF", now?: Date, sessionId = newFamilyId()) {
  return signAccessToken({ subject, sessionId, signingKey: keySetA.current, issuer: ISSUER, now });
}

function unsignedJwt(header: object, payload: object): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part(header)}.${part(payload)}.`;
}

describe("the published JWKS", () => {
  it("carries no private key material", () => {
    for (const jwk of keySetA.jwks.keys) {
      expect(jwk).not.toHaveProperty("d");
      expect(Object.keys(jwk).sort()).toEqual(["alg", "crv", "kid", "kty", "use", "x"]);
      expect(jwk.kty).toBe("OKP");
      expect(jwk.crv).toBe("Ed25519");
      expect(jwk.alg).toBe("EdDSA");
      expect(jwk.use).toBe("sig");
    }
  });

  it("names each key with a stable RFC 7638 thumbprint", async () => {
    const reloaded = await loadKeySet(join(dir, "a.pem"));
    expect(reloaded.current.kid).toBe(keySetA.current.kid);
    expect(keySetA.current.kid).not.toBe(keySetB.current.kid);
    expect(keySetA.current.kid).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("publishes one key when no rotation is in progress", () => {
    expect(keySetA.jwks.keys).toHaveLength(1);
    expect(keySetA.previous).toBeUndefined();
  });
});

describe("minting", () => {
  it("sets exp to exactly 15 minutes after iat", async () => {
    const minted = await mint();
    expect(minted.expiresAt - minted.issuedAt).toBe(ACCESS_TOKEN_TTL_SECONDS);
    expect(ACCESS_TOKEN_TTL_SECONDS).toBe(900);
  });

  it("signs with EdDSA and names the key in the header", async () => {
    const header = decodeProtectedHeader((await mint()).token);
    expect(header.alg).toBe(ACCESS_TOKEN_ALG);
    expect(header.kid).toBe(keySetA.current.kid);
    expect(header.typ).toBe("JWT");
  });

  it("carries the subject, jti, sid, iss and aud — and nothing about authority", async () => {
    const sessionId = newFamilyId();
    const minted = await mint("sub_notarealsubject", undefined, sessionId);
    const claims = await verifyAccessToken(minted.token, createJwksKeyStore(keySetA.jwks), {
      issuer: ISSUER,
    });
    expect(claims).toEqual({
      sub: "sub_notarealsubject",
      jti: minted.jti,
      sid: sessionId,
      iat: minted.issuedAt,
      exp: minted.expiresAt,
      iss: ISSUER,
      aud: ACCESS_TOKEN_AUDIENCE,
    });
    for (const forbidden of ["grants", "roles", "permissions", "scope", "admin"]) {
      expect(claims).not.toHaveProperty(forbidden);
    }
  });

  it("refuses to mint for an empty subject", async () => {
    await expect(
      signAccessToken({
        subject: "  ",
        sessionId: newFamilyId(),
        signingKey: keySetA.current,
        issuer: ISSUER,
      }),
    ).rejects.toThrow(TypeError);
  });
});

describe("verification", () => {
  it("accepts a token against the JWKS that published its key", async () => {
    const minted = await mint();
    const claims = await verifyAccessToken(minted.token, createJwksKeyStore(keySetA.jwks), {
      issuer: ISSUER,
    });
    expect(claims.sub).toBe("sub_01H8XABCDEF");
  });

  it("rejects that same token against any other JWKS", async () => {
    const minted = await mint();
    await expect(verifyAccessToken(minted.token, createJwksKeyStore(keySetB.jwks), { issuer: ISSUER })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it("rejects a token signed with a different key", async () => {
    const forged = await signAccessToken({
      subject: "sub_01H8XABCDEF",
      sessionId: newFamilyId(),
      signingKey: keySetB.current,
      issuer: ISSUER,
    });
    await expect(verifyAccessToken(forged.token, createJwksKeyStore(keySetA.jwks), { issuer: ISSUER })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it('rejects an unsigned token claiming alg: "none"', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = unsignedJwt(
      { alg: "none", typ: "JWT", kid: keySetA.current.kid },
      {
        sub: "sub_01H8XABCDEF",
        jti: "forged",
        iat: now,
        exp: now + ACCESS_TOKEN_TTL_SECONDS,
        iss: ISSUER,
        aud: ACCESS_TOKEN_AUDIENCE,
      },
    );
    await expect(verifyAccessToken(token, createJwksKeyStore(keySetA.jwks), { issuer: ISSUER })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it("rejects an HS256 token signed with the public key's own bytes", async () => {
    const publicKeyBytes = Buffer.from(String(keySetA.current.publicJwk.x), "base64url");
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ jti: "forged" })
      .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: keySetA.current.kid })
      .setSubject("sub_01H8XABCDEF")
      .setIssuer(ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + ACCESS_TOKEN_TTL_SECONDS)
      .sign(new Uint8Array(publicKeyBytes));

    await expect(verifyAccessToken(token, createJwksKeyStore(keySetA.jwks), { issuer: ISSUER })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it("rejects an expired token", async () => {
    const stale = await mint("sub_01H8XABCDEF", new Date(Date.now() - 20 * 60_000));
    await expect(verifyAccessToken(stale.token, createJwksKeyStore(keySetA.jwks), { issuer: ISSUER })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it("rejects a token whose iss is not this Ward", async () => {
    const minted = await signAccessToken({
      subject: "sub_01H8XABCDEF",
      sessionId: newFamilyId(),
      signingKey: keySetA.current,
      issuer: "https://evil.example",
    });
    await expect(verifyAccessToken(minted.token, createJwksKeyStore(keySetA.jwks), { issuer: ISSUER })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it("rejects a token minted for a different audience", async () => {
    const minted = await signAccessToken({
      subject: "sub_01H8XABCDEF",
      sessionId: newFamilyId(),
      signingKey: keySetA.current,
      issuer: ISSUER,
      audience: "some-other-estate",
    });
    await expect(verifyAccessToken(minted.token, createJwksKeyStore(keySetA.jwks), { issuer: ISSUER })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it("rejects a token that omits exp entirely", async () => {
    const token = await new SignJWT({ jti: "no-exp" })
      .setProtectedHeader({ alg: ACCESS_TOKEN_ALG, typ: "JWT", kid: keySetA.current.kid })
      .setSubject("sub_01H8XABCDEF")
      .setIssuer(ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt()
      .sign(keySetA.current.privateKey);
    await expect(verifyAccessToken(token, createJwksKeyStore(keySetA.jwks), { issuer: ISSUER })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });
});

describe("key rotation", () => {
  it("publishes both keys and verifies tokens signed by either", async () => {
    await copyFile(join(dir, "a.pem"), previousSigningKeyPath(join(dir, "b.pem")));
    const rotating = await loadKeySet(join(dir, "b.pem"));

    expect(rotating.jwks.keys.map((k) => k.kid)).toEqual([keySetB.current.kid, keySetA.current.kid]);
    expect(rotating.current.kid).toBe(keySetB.current.kid);

    const store = createJwksKeyStore(rotating.jwks);
    const oldToken = await signAccessToken({
      subject: "sub_still_valid",
      sessionId: newFamilyId(),
      signingKey: keySetA.current,
      issuer: ISSUER,
    });
    const newToken = await signAccessToken({
      subject: "sub_fresh",
      sessionId: newFamilyId(),
      signingKey: rotating.current,
      issuer: ISSUER,
    });

    expect((await verifyAccessToken(oldToken.token, store, { issuer: ISSUER })).sub).toBe("sub_still_valid");
    expect((await verifyAccessToken(newToken.token, store, { issuer: ISSUER })).sub).toBe("sub_fresh");

    await rm(previousSigningKeyPath(join(dir, "b.pem")));
  });

  it("refuses to publish the same key twice", async () => {
    const previous = previousSigningKeyPath(join(dir, "a.pem"));
    await copyFile(join(dir, "a.pem"), previous);
    await expect(loadKeySet(join(dir, "a.pem"))).rejects.toThrow(/same key as the current one/);
    await rm(previous);
  });

  it("derives the previous key's path from the current one", () => {
    expect(previousSigningKeyPath("/srv/ward/api/data/signing-key.pem")).toBe(
      "/srv/ward/api/data/signing-key.previous.pem",
    );
    expect(previousSigningKeyPath("/srv/ward/key")).toBe("/srv/ward/key.previous");
  });
});

describe("key loading refuses to guess", () => {
  it("fails loudly and names the fix when the key file is absent", async () => {
    const promise = loadKeySet(join(dir, "definitely-not-here.pem"));
    await expect(promise).rejects.toThrow(SigningKeyError);
    await expect(promise).rejects.toThrow(/npm run keygen/);
    await expect(promise).rejects.toThrow(/definitely-not-here\.pem/);
  });

  it("rejects a private key that is not Ed25519", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const path = join(dir, "rsa.pem");
    await writeFile(path, privateKey.export({ type: "pkcs8", format: "pem" }));
    await expect(loadKeySet(path)).rejects.toThrow(/Ed25519 only/);
  });

  it("rejects a file that is not a key at all", async () => {
    const path = join(dir, "garbage.pem");
    await writeFile(path, "this is not a PEM\n");
    await expect(loadKeySet(path)).rejects.toThrow(/not a readable private key/);
  });
});

describe("keygen", () => {
  it("writes a 0600 key and refuses to overwrite it", async () => {
    const path = join(dir, "once.pem");
    const first = await generateSigningKeyFile(path);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(first.mode).toBe(0o600);

    await expect(generateSigningKeyFile(path)).rejects.toThrow(/refusing to overwrite/);
    await expect(generateSigningKeyFile(path)).rejects.toThrow(/npm run keygen/);
    await expect(generateSigningKeyFile(path)).rejects.toThrow(/wait at least 30 days/);

    const forced = await generateSigningKeyFile(path, { force: true });
    expect(forced.kid).not.toBe(first.kid);
  });

  it("restores 0600 on a forced overwrite of a loose file, and reports what it observes", async () => {
    const path = join(dir, "loosened.pem");
    await generateSigningKeyFile(path);

    await chmod(path, 0o666);
    expect((await stat(path)).mode & 0o777).toBe(0o666);

    const forced = await generateSigningKeyFile(path, { force: true });

    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(forced.mode).toBe(0o600);
  });
});

describe("the loader is not indifferent to key permissions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("warns at boot on a key any other account can read, and still boots", async () => {
    const path = join(dir, "world-readable.pem");
    const { kid } = await generateSigningKeyFile(path);
    await chmod(path, 0o666);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const loaded = await loadKeySet(path);

    expect(loaded.current.kid).toBe(kid);
    const messages = warn.mock.calls.map((call) => String(call[0]));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(path);
    expect(messages[0]).toContain("0666");
    expect(messages[0]).toContain(`chmod 600 ${path}`);
  });

  it("says nothing about an owner-only key", async () => {
    const path = join(dir, "tight.pem");
    await generateSigningKeyFile(path);
    await chmod(path, 0o400);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await loadKeySet(path);

    expect(warn).not.toHaveBeenCalled();
  });
});

describe("the previous-key slot is trust granted by a filename", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("warns, naming the kid, whenever a second key is being trusted", async () => {
    const current = join(dir, "rotating.pem");
    await generateSigningKeyFile(current);
    const previous = previousSigningKeyPath(current);
    await copyFile(join(dir, "a.pem"), previous);
    await chmod(previous, 0o600);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rotating = await loadKeySet(current);

    expect(rotating.previous?.kid).toBe(keySetA.current.kid);
    const messages = warn.mock.calls.map((call) => String(call[0]));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(keySetA.current.kid);
    expect(messages[0]).toContain(previous);
    expect(messages[0]).toContain("30 days");
    expect(messages[0]).toMatch(/rm /);

    await rm(previous);
  });

  it("says nothing in the ordinary one-key steady state", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const loaded = await loadKeySet(join(dir, "a.pem"));

    expect(loaded.previous).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});
