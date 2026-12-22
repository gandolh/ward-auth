import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";

import { getDb } from "../db/connection.js";
import { deleteExpiredRefreshTokens } from "../db/refresh-tokens.js";
import { deleteExpiredVerificationTokens } from "../db/verification-tokens.js";
import { sweepExpiredOidcRows } from "../oidc/adapter.js";

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;

// A session's tokens all carry the expiry of its sign-in, so its rows go together and only once it is over: a spent
// token of a session that can still be used is always there to be recognised.
async function sweep(app: FastifyInstance): Promise<void> {
  try {
    const db = await getDb();
    const sessionTokens = deleteExpiredRefreshTokens(db);
    const confirmations = deleteExpiredVerificationTokens(db);
    const { payloads, authorizations } = sweepExpiredOidcRows(db);
    const signInRows = payloads + authorizations;
    if (sessionTokens + confirmations + signInRows > 0) {
      app.log.info({ sessionTokens, confirmations, signInRows }, "swept expired rows");
    }
  } catch (err) {
    app.log.warn({ err }, "expiry sweep failed");
  }
}

async function expirySweep(app: FastifyInstance): Promise<void> {
  let timer: NodeJS.Timeout | undefined;

  app.addHook("onReady", async () => {
    await sweep(app);
    timer = setInterval(() => void sweep(app), SWEEP_INTERVAL_MS);
    timer.unref();
  });

  app.addHook("onClose", async () => {
    if (timer !== undefined) clearInterval(timer);
  });
}

export const expirySweepPlugin = fp(expirySweep, { name: "ward-expiry-sweep" });
