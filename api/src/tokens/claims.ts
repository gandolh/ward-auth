export const ACCESS_TOKEN_ALG = "EdDSA";

export const SIGNING_KEY_CURVE = "Ed25519";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

export const ACCESS_TOKEN_AUDIENCE = "ward-estate";

export const ACCESS_TOKEN_CLOCK_TOLERANCE_SECONDS = 5;

export interface AccessTokenClaims {
  sub: string;
  jti: string;
  sid: string;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}
