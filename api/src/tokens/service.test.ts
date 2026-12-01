import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateSigningKeyFile } from "./keygen.js";
import { signAccessToken } from "./mint.js";
import { AccessTokenVerificationError } from "./verify.js";
import { newFamilyId } from "../db/refresh-tokens.js";
import type { AccessTokenClaims } from "./claims.js";
import type { WardKeySet } from "./keys.js";

const ORIGIN = "https://gandolh.ro";

let dir: string;
let keySet: WardKeySet;
let verifyWardAccessToken: (token: string) => Promise<AccessTokenClaims>;

type WithOverrides = (token: string, overrides?: Record<string, unknown>) => Promise<unknown>;
let forced: WithOverrides;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-service-verify-"));

  process.env["PORT"] = "8799";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "ward.db");
  process.env["WARD_ADMIN_USERNAME"] = "test-superuser";
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = ORIGIN;
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = "api/mail-outbox";
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";

  const config = await import("../config.js");
  await generateSigningKeyFile(config.WARD_SIGNING_KEY_PATH);

  const service = await import("./service.js");
  verifyWardAccessToken = service.verifyWardAccessToken;
  forced = service.verifyWardAccessToken;
  keySet = await service.getKeySet();
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function wardSigned(params: { subject?: string; issuer?: string; audience?: string; now?: Date }) {
  return signAccessToken({
    subject: params.subject ?? "sub_01H8XABCDEF",
    sessionId: newFamilyId(),
    signingKey: keySet.current,
    issuer: params.issuer ?? ORIGIN,
    ...(params.audience === undefined ? {} : { audience: params.audience }),
    ...(params.now === undefined ? {} : { now: params.now }),
  });
}

describe("verifyWardAccessToken pins every claim itself", () => {
  it("accepts a token Ward just minted", async () => {
    const { mintAccessToken } = await import("./service.js");
    const minted = await mintAccessToken("sub_live", newFamilyId());

    const claims = await verifyWardAccessToken(minted.token);
    expect(claims.sub).toBe("sub_live");
    expect(claims.iss).toBe(ORIGIN);
  });

  it("takes no options argument at all", async () => {
    const { mintAccessToken } = await import("./service.js");
    const minted = await mintAccessToken("sub_live", newFamilyId());
    // @ts-expect-error verifyWardAccessToken takes a token and nothing else.
    const claims = await verifyWardAccessToken(minted.token, { clockToleranceSeconds: 5 });
    expect(claims.sub).toBe("sub_live");
  });

  it("cannot be made to extend a token's lifetime", async () => {
    const stale = await wardSigned({ now: new Date(Date.now() - 30 * 86_400_000) });

    await expect(verifyWardAccessToken(stale.token)).rejects.toThrow(AccessTokenVerificationError);
    await expect(forced(stale.token, { clockToleranceSeconds: 60 * 86_400 })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it("cannot be made to accept a foreign issuer", async () => {
    const foreign = await wardSigned({ issuer: "https://evil.example" });

    await expect(verifyWardAccessToken(foreign.token)).rejects.toThrow(AccessTokenVerificationError);
    for (const overrides of [{ issuer: undefined }, { issuer: "https://evil.example" }, { issuer: null }]) {
      await expect(forced(foreign.token, overrides)).rejects.toThrow(AccessTokenVerificationError);
    }
  });

  it("cannot be made to accept a foreign audience", async () => {
    const foreign = await wardSigned({ audience: "some-other-estate" });

    await expect(verifyWardAccessToken(foreign.token)).rejects.toThrow(AccessTokenVerificationError);
    for (const overrides of [{ audience: "some-other-estate" }, { audience: undefined }]) {
      await expect(forced(foreign.token, overrides)).rejects.toThrow(AccessTokenVerificationError);
    }
  });

  it("cannot be made to backdate the clock", async () => {
    const stale = await wardSigned({ now: new Date(Date.now() - 30 * 86_400_000) });

    await expect(forced(stale.token, { currentDate: new Date(Date.now() - 30 * 86_400_000) })).rejects.toThrow(
      AccessTokenVerificationError,
    );
  });

  it("ignores an override even when every dangerous field is set at once", async () => {
    const stale = await wardSigned({
      issuer: "https://evil.example",
      audience: "some-other-estate",
      now: new Date(Date.now() - 30 * 86_400_000),
    });

    await expect(
      forced(stale.token, {
        issuer: undefined,
        audience: "some-other-estate",
        clockToleranceSeconds: 365 * 86_400,
        currentDate: new Date(Date.now() - 30 * 86_400_000),
      }),
    ).rejects.toThrow(AccessTokenVerificationError);
  });
});
