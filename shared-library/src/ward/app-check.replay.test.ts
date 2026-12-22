import { generateKeyPairSync } from "node:crypto";
import { expect, it } from "vitest";

import { createWardClient } from "./client.js";

// The steps of .claude/skills/verify-sessions/AppCheck.tla on the real client, with a clock the test moves.

const JWK = { ...generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" }), kid: "k1", alg: "EdDSA" };

it("AnAppSeesTheEndInTime: the 30 seconds count from the question, not from its answer", async () => {
  let now = 0;
  let live = true;
  const asked: Array<() => void> = [];
  let onAsked = (): void => {};
  const nextQuestion = (): Promise<void> =>
    new Promise((resolve) => {
      onAsked = resolve;
    });

  const client = await createWardClient({
    issuer: "https://ward.test/ward-api/oidc",
    clientId: "app",
    clientKey: Buffer.from(JSON.stringify(JWK)).toString("base64url"),
    redirectUri: "https://app.test/api/auth/ward/callback",
    now: () => now,
    fetch: async () => {
      const body = live ? { active: true, role: "user" } : { active: false };
      await new Promise<void>((resolve) => {
        asked.push(resolve);
        onAsked();
      });
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  const firstQuestion = nextQuestion();
  const first = client.checkSession("sid", "subject");
  await firstQuestion;

  // The session ends right after Ward read it, and the answer takes 4.9 seconds.
  live = false;
  now = 4_900;
  asked[0]?.();
  expect(await first).toEqual({ active: true, role: "user" });

  now = 29_999;
  expect(await client.checkSession("sid", "subject")).toEqual({ active: true, role: "user" });
  expect(asked).toHaveLength(1);

  now = 30_000;
  const secondQuestion = nextQuestion();
  const second = client.checkSession("sid", "subject");
  const next = await Promise.race([secondQuestion.then(() => "asks again"), second.then(() => "trusts the answer")]);
  expect(next).toBe("asks again");
  asked[1]?.();
  expect(await second).toEqual({ active: false });
});
