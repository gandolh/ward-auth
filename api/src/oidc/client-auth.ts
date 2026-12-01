import type Database from "better-sqlite3";
import { createLocalJWKSet, decodeJwt, errors as joseErrors, jwtVerify, type JWK } from "jose";

import { getApp } from "../db/apps.js";
import { claimReplayMarker, epochNow } from "./adapter.js";
import { CLIENT_ASSERTION_ALGS, clientMetadataFor } from "./clients.js";

export const CLIENT_ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

export const CLIENT_ASSERTION_CLOCK_TOLERANCE_SECONDS = 15;

export type ClientAuthRejection =
  "absent" | "malformed" | "unknown_client" | "invalid_signature" | "invalid_claims" | "replayed";

export type ClientAuthResult =
  { readonly ok: true; readonly clientId: string } | { readonly ok: false; readonly reason: ClientAuthRejection };

export interface VerifyClientAssertionOptions {
  audience: string | string[];
}

export async function verifyClientAssertion(
  db: Database.Database,
  assertion: string | undefined,
  options: VerifyClientAssertionOptions,
): Promise<ClientAuthResult> {
  if (assertion === undefined || assertion.length === 0) return { ok: false, reason: "absent" };
  if (assertion.length > 8192) return { ok: false, reason: "malformed" };

  let clientId: unknown;
  try {
    clientId = decodeJwt(assertion).iss;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof clientId !== "string" || clientId.length === 0) {
    return { ok: false, reason: "malformed" };
  }

  const row = getApp(db, clientId);
  const metadata = row === undefined ? undefined : clientMetadataFor(row);
  if (metadata === undefined) return { ok: false, reason: "unknown_client" };
  const keys = createLocalJWKSet(metadata["jwks"] as { keys: JWK[] });

  let payload: { jti?: unknown; exp?: unknown };
  try {
    ({ payload } = await jwtVerify(assertion, keys, {
      algorithms: CLIENT_ASSERTION_ALGS,
      issuer: clientId,
      subject: clientId,
      audience: options.audience,
      requiredClaims: ["exp", "jti"],
      clockTolerance: CLIENT_ASSERTION_CLOCK_TOLERANCE_SECONDS,
    }));
  } catch (error) {
    if (error instanceof joseErrors.JWTClaimValidationFailed || error instanceof joseErrors.JWTExpired) {
      return { ok: false, reason: "invalid_claims" };
    }
    return { ok: false, reason: "invalid_signature" };
  }

  if (typeof payload.jti !== "string" || payload.jti.length === 0 || typeof payload.exp !== "number") {
    return { ok: false, reason: "invalid_claims" };
  }

  const fresh = claimReplayMarker(
    db,
    clientId,
    payload.jti,
    payload.exp + CLIENT_ASSERTION_CLOCK_TOLERANCE_SECONDS,
    epochNow(),
  );
  if (!fresh) return { ok: false, reason: "replayed" };

  return { ok: true, clientId };
}
