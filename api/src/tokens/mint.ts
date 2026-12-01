import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { ACCESS_TOKEN_ALG, ACCESS_TOKEN_AUDIENCE, ACCESS_TOKEN_TTL_SECONDS } from "./claims.js";
import type { WardSigningKey } from "./keys.js";

export interface MintedAccessToken {
  readonly token: string;
  readonly jti: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly kid: string;
}

export interface SignAccessTokenParams {
  subject: string;
  sessionId: string;
  signingKey: WardSigningKey;
  issuer: string;
  audience?: string;
  now?: Date;
}

export async function signAccessToken(params: SignAccessTokenParams): Promise<MintedAccessToken> {
  const subject = params.subject;
  if (typeof subject !== "string" || subject.trim().length === 0) {
    throw new TypeError("signAccessToken: subject must be a non-empty string");
  }
  if (params.issuer.trim().length === 0) {
    throw new TypeError("signAccessToken: issuer must be a non-empty string");
  }
  const sessionId = params.sessionId;
  if (typeof sessionId !== "string" || sessionId.trim().length === 0) {
    throw new TypeError("signAccessToken: sessionId must be a non-empty string");
  }

  const jti = randomUUID();
  const issuedAt = Math.floor((params.now?.getTime() ?? Date.now()) / 1000);
  const expiresAt = issuedAt + ACCESS_TOKEN_TTL_SECONDS;

  const token = await new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: ACCESS_TOKEN_ALG, kid: params.signingKey.kid, typ: "JWT" })
    .setSubject(subject)
    .setJti(jti)
    .setIssuer(params.issuer)
    .setAudience(params.audience ?? ACCESS_TOKEN_AUDIENCE)
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAt)
    .sign(params.signingKey.privateKey);

  return { token, jti, issuedAt, expiresAt, kid: params.signingKey.kid };
}
