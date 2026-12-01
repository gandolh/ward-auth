import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ORIGIN = "http://gandolh.ro";

let dir: string;
let superuser: typeof import("./superuser.js");
let cookie: typeof import("./cookie.js");

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-superuser-origin-"));

  process.env["PORT"] = "8798";
  process.env["HOST"] = "127.0.0.1";
  process.env["WARD_DB_PATH"] = join(dir, "unused.db");
  process.env["WARD_ADMIN_USERNAME"] = "break-glass";
  process.env["WARD_ADMIN_PASSWORD"] = "a-long-random-break-glass-password";
  process.env["WARD_SIGNING_KEY_PATH"] = join(dir, "signing-key.pem");
  process.env["WARD_PUBLIC_ORIGIN"] = ORIGIN;
  process.env["WARD_MAIL_TRANSPORT"] = "file";
  process.env["WARD_MAIL_FILE_DIR"] = "api/mail-outbox";
  process.env["WARD_MAIL_FROM"] = "ward@gandolh.ro";

  superuser = await import("./superuser.js");
  cookie = await import("./cookie.js");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("plain HTTP on a real hostname", () => {
  it("keeps Secure on the console cookie, exactly as the session cookies do", async () => {
    expect(cookie.secureCookiesFor(ORIGIN)).toBe(true);

    await expect(superuser.consoleCookieSecure()).resolves.toBe(true);

    const header = superuser.consoleSessionSetCookie("wcs_abc", {
      secure: await superuser.consoleCookieSecure(),
    });
    expect(header).toContain("Secure");

    const cleared = superuser.consoleSessionClearCookie({
      secure: await superuser.consoleCookieSecure(),
    });
    expect(cleared).toContain("Secure");
  });

  it("agrees with wardSecureCookies, because it is the same function", async () => {
    await expect(superuser.consoleCookieSecure()).resolves.toBe(await cookie.wardSecureCookies());
  });
});
