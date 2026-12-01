import { createLocalJWKSet, jwtVerify } from "jose";
import type { JSONWebKeySet } from "jose";
import {
  ACCESS_TOKEN_ALG,
  ACCESS_TOKEN_AUDIENCE,
  ACCESS_TOKEN_CLOCK_TOLERANCE_SECONDS,
  type AccessTokenClaims,
} from "./claims.js";

export type WardKeyStore = ReturnType<typeof createLocalJWKSet>;

export function createJwksKeyStore(jwks: JSONWebKeySet): WardKeyStore {
  return createLocalJWKSet(jwks);
}

export interface VerifyAccessTokenOptions {
  issuer: string;
  audience?: string;
  clockToleranceSeconds?: number;
  currentDate?: Date;
}

export class AccessTokenVerificationError extends Error {
  override readonly name = "AccessTokenVerificationError";

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
  }
}

export async function verifyAccessToken(
  token: string,
  keyStore: WardKeyStore,
  options: VerifyAccessTokenOptions,
): Promise<AccessTokenClaims> {
  let payload: Record<string, unknown>;
  try {
    const result = await jwtVerify(token, keyStore, {
      algorithms: [ACCESS_TOKEN_ALG],
      issuer: options.issuer,
      audience: options.audience ?? ACCESS_TOKEN_AUDIENCE,
      clockTolerance: options.clockToleranceSeconds ?? ACCESS_TOKEN_CLOCK_TOLERANCE_SECONDS,
      ...(options.currentDate ? { currentDate: options.currentDate } : {}),
      requiredClaims: ["sub", "jti", "sid", "iat", "exp", "iss", "aud"],
      typ: "JWT",
    });
    payload = result.payload;
  } catch (cause) {
    throw new AccessTokenVerificationError("access token is not valid", { cause });
  }

  const { sub, jti, sid, iat, exp, iss, aud } = payload;
  if (
    typeof sub !== "string" ||
    typeof jti !== "string" ||
    typeof sid !== "string" ||
    typeof iat !== "number" ||
    typeof exp !== "number" ||
    typeof iss !== "string" ||
    typeof aud !== "string"
  ) {
    throw new AccessTokenVerificationError("access token verified but its claims are not the shape Ward mints");
  }

  return { sub, jti, sid, iat, exp, iss, aud };
}
