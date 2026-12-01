import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-jwks-boot-"));

  process.env["PORT"] = "8799";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "ward.db");
  process.env["WARD_ADMIN_USERNAME"] = "test-superuser";
  process.env["WARD_ADMIN_PASSWORD"] = "test-superuser-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = "https://gandolh.ro";
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = "api/mail-outbox";
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("booting without a signing key", () => {
  it("refuses to build the app, and the error names the fix", async () => {
    const { buildApp } = await import("../app.js");

    await expect(buildApp()).rejects.toThrow(/npm run keygen/);
    await expect(buildApp()).rejects.toThrow(/signing key not found/);
  });
});
