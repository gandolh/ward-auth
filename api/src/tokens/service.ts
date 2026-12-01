import type { JSONWebKeySet } from "jose";
import { loadKeySet, type WardKeySet } from "./keys.js";
import { signAccessToken, type MintedAccessToken } from "./mint.js";
import { createJwksKeyStore, verifyAccessToken, type WardKeyStore } from "./verify.js";
import type { AccessTokenClaims } from "./claims.js";

let keySetPromise: Promise<WardKeySet> | undefined;
let keyStore: WardKeyStore | undefined;

export async function getKeySet(): Promise<WardKeySet> {
  keySetPromise ??= (async () => {
    const { WARD_SIGNING_KEY_PATH } = await import("../config.js");
    return loadKeySet(WARD_SIGNING_KEY_PATH);
  })();
  return keySetPromise;
}

export async function getPublicJwks(): Promise<JSONWebKeySet> {
  return (await getKeySet()).jwks;
}

export async function mintAccessToken(subject: string, sessionId: string): Promise<MintedAccessToken> {
  const [keySet, { WARD_PUBLIC_ORIGIN }] = await Promise.all([getKeySet(), import("../config.js")]);
  return signAccessToken({
    subject,
    sessionId,
    signingKey: keySet.current,
    issuer: WARD_PUBLIC_ORIGIN,
  });
}

export async function verifyWardAccessToken(token: string): Promise<AccessTokenClaims> {
  const [keySet, { WARD_PUBLIC_ORIGIN }] = await Promise.all([getKeySet(), import("../config.js")]);
  keyStore ??= createJwksKeyStore(keySet.jwks);
  return verifyAccessToken(token, keyStore, { issuer: WARD_PUBLIC_ORIGIN });
}

export function resetTokenServiceForTests(): void {
  keySetPromise = undefined;
  keyStore = undefined;
}
