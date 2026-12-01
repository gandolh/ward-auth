import { generateKeyPairSync } from "node:crypto";
import { pathToFileURL } from "node:url";
import { calculateJwkThumbprint } from "jose";

export interface ClientKeyPair {
  privateJwk: Record<string, string>;
  publicJwk: Record<string, string>;
  envValue: string;
}

export const CLIENT_KEY_ENV = "WARD_OIDC_CLIENT_KEY";

export async function generateClientKeyPair(): Promise<ClientKeyPair> {
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" }) as { crv: string; x: string; d: string };
  const kid = await calculateJwkThumbprint({ kty: "OKP", crv: jwk.crv, x: jwk.x });

  const publicJwk = { kty: "OKP", crv: jwk.crv, x: jwk.x, kid, use: "sig" };
  const privateJwk = { ...publicJwk, d: jwk.d };
  return {
    privateJwk,
    publicJwk,
    envValue: Buffer.from(JSON.stringify(privateJwk), "utf8").toString("base64url"),
  };
}

export function decodeClientKey(envValue: string): Record<string, string> {
  return JSON.parse(Buffer.from(envValue, "base64url").toString("utf8")) as Record<string, string>;
}

async function main(): Promise<void> {
  const slug = process.argv[2];
  if (slug === undefined || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    console.error("usage: npm run oidc-client-key --workspace=api -- <app-slug>");
    process.exit(2);
  }
  const pair = await generateClientKeyPair();
  console.log(
    [
      `# ${slug}: Ward OIDC client key, generated ${new Date().toISOString()}`,
      "#",
      "# 1. The app's environment (its gitignored .env, or the deploy's secrets).",
      "#    This is the app's private key. Never commit it and never paste it into Ward.",
      `${CLIENT_KEY_ENV}=${pair.envValue}`,
      "#",
      `# 2. Ward's console: Apps → ${slug} → Sign in with Ward → public key.`,
      JSON.stringify(pair.publicJwk),
    ].join("\n"),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
