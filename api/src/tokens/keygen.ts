import { generateKeyPairSync } from "node:crypto";
import { chmod, mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { REFRESH_TOKEN_TTL_SECONDS } from "../auth/cookie.js";
import { loadKeySet, previousSigningKeyPath, SigningKeyError } from "./keys.js";

export interface GenerateSigningKeyResult {
  path: string;
  kid: string;
  mode: number;
}

export async function generateSigningKeyFile(
  path: string,
  options: { force?: boolean } = {},
): Promise<GenerateSigningKeyResult> {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });

  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, pem, { encoding: "utf8", mode: 0o600, flag: options.force ? "w" : "wx" });
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "EEXIST") {
      throw new SigningKeyError(
        `refusing to overwrite the existing signing key at ${path}.\n\n` +
          `Replacing a live signing key invalidates every access token in the estate at once.\n` +
          `To ROTATE without signing anyone out:\n\n` +
          `    mv ${path} ${previousSigningKeyPath(path)}\n` +
          `    npm run keygen\n` +
          `    # restart Ward; wait at least ${REFRESH_TOKEN_TTL_SECONDS / 86_400} days; then remove the .previous key\n` +
          `    # a leaked key is another case: remove it at once\n\n` +
          `If you really do mean to destroy this key, pass --force.`,
        { cause },
      );
    }
    throw new SigningKeyError(`could not write a signing key to ${path}.`, { cause });
  }

  try {
    await chmod(path, 0o600);
  } catch (cause) {
    throw new SigningKeyError(
      `wrote a signing key to ${path} but could not set its permissions to 0600. ` +
        `Fix it by hand before starting Ward: chmod 600 ${path}`,
      { cause },
    );
  }

  const keySet = await loadKeySet(path);
  const mode = (await stat(path)).mode & 0o777;
  return { path, kid: keySet.current.kid, mode };
}

function formatMode(mode: number): string {
  return `0${mode.toString(8).padStart(3, "0")}`;
}

async function main(argv: string[]): Promise<number> {
  const force = argv.includes("--force");
  const positional = argv.filter((arg) => !arg.startsWith("--"));

  let path: string;
  if (positional.length > 0) {
    path = resolve(process.cwd(), positional[0] as string);
  } else {
    const { WARD_SIGNING_KEY_PATH } = await import("../config.js");
    path = WARD_SIGNING_KEY_PATH;
  }

  try {
    const { kid, mode } = await generateSigningKeyFile(path, { force });
    const modeWarning =
      mode === 0o600
        ? ""
        : `\n  !! WARNING: the key file is mode ${formatMode(mode)}, NOT 0600.\n` +
          `  !! Ward's private signing key is readable or writable by another account\n` +
          `  !! on this machine, which is enough to mint tokens for any subject.\n` +
          `  !! Fix it now:  chmod 600 ${path}\n`;
    process.stdout.write(
      `\nWard signing key written.\n\n` +
        `  path : ${path}\n` +
        `  kid  : ${kid}\n` +
        `  mode : ${formatMode(mode)}\n` +
        modeWarning +
        `\n` +
        `This is the estate's ONLY signing key. Every access token for every app is\n` +
        `signed with it, and the public half is served at /.well-known/jwks.json.\n\n` +
        `  * It is gitignored (*.pem, *.key, api/data/) and must stay that way.\n` +
        `  * Back it up SEPARATELY from the repository, somewhere you would still\n` +
        `    have after losing this machine. There is no way to recreate it. A\n` +
        `    replacement signs nobody out of an app: see "The signing key" in the\n` +
        `    docs before you make one.\n` +
        `  * Never copy it into an app. Apps verify with the public key; only Ward\n` +
        `    signs (wiki/decisions-tokens.md).\n\n`,
    );
    return 0;
  } catch (err) {
    process.stderr.write(`\nkeygen failed.\n\n${err instanceof Error ? err.message : String(err)}\n\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
