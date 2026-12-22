import type Database from "better-sqlite3";
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { errors, type default as Provider } from "oidc-provider";
import { z } from "zod";

import { REFRESH_COOKIE_NAME, readCookie } from "../auth/cookie.js";
import { recordRepeatedAudit } from "../audit.js";
import { recordAudit } from "../db/audit-log.js";
import { getApp } from "../db/apps.js";
import { wardRole, wardSessionFor, type WardBrowserSession } from "./account.js";
import { epochNow } from "./adapter.js";
import { recordAuthorization } from "./authorizations.js";
import { DENIAL_DESCRIPTIONS, type Denial } from "./denials.js";
import { INTERACTION_INTERNAL_PREFIX, chooserUrlFor, loginUrlFor, type OidcLayout } from "./layout.js";
import { GRANT_TTL_SECONDS, ID_TOKEN_CLAIMS, plainPage } from "./provider.js";

const uidParams = z.object({ uid: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) });

interface InteractionRoutesOptions {
  resolve: () => Promise<{ db: Database.Database; provider: Provider }>;
  layout: OidcLayout;
}

export async function interactionRoutes(
  app: FastifyInstance,
  { resolve, layout }: InteractionRoutesOptions,
): Promise<void> {
  async function loadInteraction(provider: Provider, request: FastifyRequest, reply: FastifyReply) {
    reply.header("cache-control", "no-store");
    const params = uidParams.safeParse(request.params);
    if (!params.success) {
      await expired(reply);
      return undefined;
    }
    try {
      const details = await provider.interactionDetails(request.raw, reply.raw);
      if (details.uid !== params.data.uid) {
        await expired(reply);
        return undefined;
      }
      return details;
    } catch (error) {
      if (!(error instanceof errors.SessionNotFound)) throw error;
      await expired(reply);
      return undefined;
    }
  }

  async function deny(
    { db, provider }: { db: Database.Database; provider: Provider },
    request: FastifyRequest,
    reply: FastifyReply,
    clientId: string,
    reason: Denial,
    session?: WardBrowserSession,
  ) {
    const event = {
      actorKind: session === undefined ? ("system" as const) : ("account" as const),
      actorSubject: session?.subject ?? null,
      actorLabel: session?.user.username ?? "ward",
      action: "oidc.denied",
      targetKind: "app" as const,
      targetId: clientId,
      detail: { reason, ...(session === undefined ? {} : { family: session.familyId }) },
    };
    if (session === undefined && reason === "cancelled") recordRepeatedAudit(db, "oidc.cancelled", event);
    else recordAudit(db, event);
    const returnTo = await provider.interactionResult(
      request.raw,
      reply.raw,
      { error: "access_denied", error_description: DENIAL_DESCRIPTIONS[reason] },
      { mergeWithLastSubmission: false },
    );
    return reply.redirect(returnTo, 303);
  }

  async function resume(request: FastifyRequest, reply: FastifyReply, chose: boolean) {
    const { db, provider } = await resolve();
    const details = await loadInteraction(provider, request, reply);
    if (details === undefined) return reply;

    const clientId = String(details.params["client_id"]);
    const session = wardSessionFor(db, readCookie(request.headers.cookie, REFRESH_COOKIE_NAME));

    const mode = interactionMode(details, session, chose);
    if (session === undefined || mode === "form") return reply.redirect(loginUrlFor(layout, details.uid), 303);
    if (mode === "choose") return reply.redirect(chooserUrlFor(layout, details.uid), 303);

    if (session.user.disabled_at !== null) {
      return deny({ db, provider }, request, reply, clientId, "account_disabled", session);
    }

    const role = wardRole(db, session.subject, clientId);
    if (role === undefined) {
      return deny({ db, provider }, request, reply, clientId, "no_grant", session);
    }

    const grant = new provider.Grant({ accountId: session.subject, clientId });
    grant.addOIDCScope("openid");
    grant.addOIDCClaims([...ID_TOKEN_CLAIMS]);
    const grantId = await grant.save();

    recordAuthorization(db, {
      grantId,
      clientId,
      subject: session.subject,
      familyId: session.familyId,
      role,
      expiresAt: epochNow() + GRANT_TTL_SECONDS,
    });
    recordAudit(db, {
      actorKind: "account",
      actorSubject: session.subject,
      actorLabel: session.user.username,
      action: "oidc.authorize",
      targetKind: "session",
      targetId: session.familyId,
      detail: { client: clientId, role },
    });

    const returnTo = await provider.interactionResult(
      request.raw,
      reply.raw,
      {
        login: { accountId: session.subject, ts: session.authTime, remember: false },
        consent: { grantId },
      },
      { mergeWithLastSubmission: false },
    );
    return reply.redirect(returnTo, 303);
  }

  // The routes a person opens by following a link or a button: their server errors are a page, not JSON.
  const opened = { exposeHeadRoute: false, errorHandler: failedPage };

  app.get(`${INTERACTION_INTERNAL_PREFIX}/:uid`, opened, (request, reply) => resume(request, reply, false));
  app.get(`${INTERACTION_INTERNAL_PREFIX}/:uid/continue`, opened, (request, reply) => resume(request, reply, true));

  app.get(`${INTERACTION_INTERNAL_PREFIX}/:uid/client`, async (request, reply) => {
    const { db, provider } = await resolve();
    const details = await loadInteraction(provider, request, reply);
    if (details === undefined) return reply;
    const clientId = String(details.params["client_id"]);
    const row = getApp(db, clientId);
    const session = wardSessionFor(db, readCookie(request.headers.cookie, REFRESH_COOKIE_NAME));
    const account =
      session !== undefined && interactionMode(details, session, false) === "choose" ? session.user.username : null;
    return reply.code(200).send({ clientId, name: row?.name ?? clientId, account });
  });

  app.get(`${INTERACTION_INTERNAL_PREFIX}/:uid/abort`, opened, async (request, reply) => {
    const { db, provider } = await resolve();
    const details = await loadInteraction(provider, request, reply);
    if (details === undefined) return reply;
    const session = wardSessionFor(db, readCookie(request.headers.cookie, REFRESH_COOKIE_NAME));
    return deny({ db, provider }, request, reply, String(details.params["client_id"]), "cancelled", session);
  });
}

export function interactionMode(
  details: { iat?: number; params: Record<string, unknown> },
  session: WardBrowserSession | undefined,
  chose: boolean,
): "form" | "finish" | "choose" {
  if (session === undefined || needsFreshSignIn(details, session)) return "form";
  if (chose) return "finish";
  return details.iat !== undefined && session.authTime >= details.iat ? "finish" : "choose";
}

function needsFreshSignIn(
  details: { iat?: number; params: Record<string, unknown> },
  session: WardBrowserSession,
): boolean {
  const prompts = String(details.params["prompt"] ?? "").split(" ");
  if (prompts.includes("login") && session.authTime < (details.iat ?? 0)) return true;
  const maxAge = Number(details.params["max_age"]);
  if (Number.isFinite(maxAge) && details.params["max_age"] !== undefined) {
    return epochNow() - session.authTime > maxAge;
  }
  return false;
}

async function failedPage(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  if (typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500) throw error;
  request.log.error({ err: error }, "unhandled error");
  return reply
    .code(500)
    .header("cache-control", "no-store")
    .type("text/html; charset=utf-8")
    .send(plainPage("Ward could not finish this sign-in", "<p>Go back to the app and start again.</p>"));
}

async function expired(reply: FastifyReply): Promise<void> {
  await reply
    .code(400)
    .type("text/html; charset=utf-8")
    .send(plainPage("This sign-in has expired", "<p>Go back to the app and choose “Sign in with Ward” again.</p>"));
}
