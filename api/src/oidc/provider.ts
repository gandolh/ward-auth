import { hkdfSync, type KeyObject } from "node:crypto";
import type Database from "better-sqlite3";
import type { FastifyBaseLogger } from "fastify";
import Provider, { interactionPolicy, type errors, type Configuration, type KoaContextWithOIDC } from "oidc-provider";

import { recordAudit } from "../db/audit-log.js";
import { listFamily, revokeFamily } from "../db/refresh-tokens.js";
import { escapeHtml, pageShell } from "../lib/page-shell.js";
import type { WardKeySet, WardSigningKey } from "../tokens/keys.js";
import { wardFindAccount } from "./account.js";
import { sqliteAdapterFactory } from "./adapter.js";
import { CLIENT_ALG, CLIENT_ASSERTION_ALGS } from "./clients.js";
import { interactionUrl, type OidcLayout } from "./layout.js";

export const AUTHORIZATION_CODE_TTL_SECONDS = 60;
export const INTERACTION_TTL_SECONDS = 10 * 60;
export const SESSION_TTL_SECONDS = INTERACTION_TTL_SECONDS;
export const GRANT_TTL_SECONDS = 10 * 60;
export const ACCESS_TOKEN_TTL_SECONDS = 5 * 60;
export const ID_TOKEN_TTL_SECONDS = 5 * 60;

export const ID_TOKEN_CLAIMS = ["sub", "preferred_username", "ward_sid", "ward_role"] as const;

function signingJwk(key: WardSigningKey): Record<string, unknown> {
  const exported = key.privateKey.export({ format: "jwk" }) as Record<string, unknown>;
  return {
    kty: exported["kty"],
    crv: exported["crv"],
    x: exported["x"],
    d: exported["d"],
    kid: key.kid,
    alg: CLIENT_ALG,
    use: "sig",
  };
}

function cookieKeys(keySet: WardKeySet): string[] {
  const derive = (key: KeyObject): string =>
    Buffer.from(
      hkdfSync(
        "sha256",
        key.export({ format: "der", type: "pkcs8" }),
        Buffer.alloc(0),
        "ward oidc-provider cookie keys v1",
        32,
      ),
    ).toString("base64url");
  const keys = [derive(keySet.current.privateKey)];
  if (keySet.previous) keys.push(derive(keySet.previous.privateKey));
  return keys;
}

export function plainPage(title: string, body: string): string {
  return pageShell({ title, documentTitle: `${title} · Ward`, body });
}

export interface WardProviderOptions {
  db: Database.Database;
  layout: OidcLayout;
  keySet: WardKeySet;
  log: FastifyBaseLogger;
}

export function createWardProvider({ db, layout, keySet, log }: WardProviderOptions): Provider {
  const policy = interactionPolicy.base();
  const login = policy.get("login");
  if (login === undefined) throw new Error("oidc-provider's base interaction policy has no login prompt");
  login.checks.add(
    new interactionPolicy.Check(
      "ward_session",
      "Ward decides on every authorization whether the End-User is signed in",
      (ctx) =>
        ctx.oidc.result?.["login"] === undefined
          ? interactionPolicy.Check.REQUEST_PROMPT
          : interactionPolicy.Check.NO_NEED_TO_PROMPT,
    ),
    0,
  );

  const keys = keySet.previous
    ? [signingJwk(keySet.current), signingJwk(keySet.previous)]
    : [signingJwk(keySet.current)];

  const configuration: Configuration = {
    adapter: sqliteAdapterFactory(db),
    findAccount: wardFindAccount(db),
    jwks: { keys },

    clients: [],
    clientDefaults: {
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "private_key_jwt",
      id_token_signed_response_alg: CLIENT_ALG,
    },
    clientAuthMethods: ["private_key_jwt"],
    responseTypes: ["code"],
    scopes: ["openid"],
    pkce: { required: () => true },
    enabledJWA: {
      clientAuthSigningAlgValues: CLIENT_ASSERTION_ALGS,
      idTokenSigningAlgValues: [CLIENT_ALG],
    },

    claims: {
      openid: [...ID_TOKEN_CLAIMS],
      sid: null,
      auth_time: null,
      iss: null,
      acr: null,
    },
    conformIdTokenClaims: false,

    cookies: {
      keys: cookieKeys(keySet),
      long: { httpOnly: true, sameSite: "lax", path: layout.issuerPath },
      short: { httpOnly: true, sameSite: "lax" },
    },

    ttl: {
      AuthorizationCode: AUTHORIZATION_CODE_TTL_SECONDS,
      Interaction: INTERACTION_TTL_SECONDS,
      Session: SESSION_TTL_SECONDS,
      Grant: GRANT_TTL_SECONDS,
      AccessToken: ACCESS_TOKEN_TTL_SECONDS,
      IdToken: ID_TOKEN_TTL_SECONDS,
    },

    interactions: {
      policy,
      url: (_ctx, interaction) => interactionUrl(layout, interaction.uid),
    },

    features: {
      devInteractions: { enabled: false },
      rpInitiatedLogout: {
        enabled: true,
        logoutSource: async (ctx, form) => {
          ctx.body = plainPage(
            "Signing you out of Ward",
            `${form.replace("</form>", '<input type="hidden" name="logout" value="yes"/></form>')}
  <noscript><button type="submit" form="op.logoutForm">Continue</button></noscript>
  <script>document.forms[0].submit()</script>`,
          );
        },
        postLogoutSuccessSource: async (ctx) => {
          ctx.body = plainPage("Signed out", "<p>You are signed out of Ward.</p>");
        },
      },
      userinfo: { enabled: false },
      dPoP: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      resourceIndicators: { enabled: false },
      registration: { enabled: false },
      introspection: { enabled: false },
      revocation: { enabled: false },
    },

    renderError: async (ctx, out) => {
      const description = clip(out.error_description);
      ctx.type = "html";
      ctx.body = plainPage(
        "Ward could not finish this sign-in",
        `<p>Go back to the app and start again. If it keeps happening, the app's
  sign-in settings at Ward need a look.</p>
  <p><code>${escapeHtml(out.error)}</code>${description === undefined ? "" : `: ${escapeHtml(description)}`}</p>`,
      );
    },
  };

  const provider = new Provider(layout.issuer, configuration);

  provider.proxy = true;
  logProviderErrors(provider, log);

  provider.use(async (ctx: KoaContextWithOIDC, next) => {
    await next();
    if (ctx.oidc?.route !== "end_session" || ctx.status !== 200) return;
    const hint = ctx.oidc.entities.IdTokenHint as { payload?: Record<string, unknown> } | undefined;
    if (hint?.payload === undefined || ctx.oidc.entities.Client === undefined) return;
    endWardFamily(db, hint.payload, ctx.oidc.entities.Client.clientId);
  });

  return provider;
}

// A description can repeat what a request sent, so the page and the log take only the start of it.
const clip = (description: string | undefined): string | undefined => description?.slice(0, 200);

// The provider answers a failed sign-in itself and only says why in these events. The request's parameters hold codes,
// assertions and tokens, so the client id is all that is read from them.
function logProviderErrors(provider: Provider, log: FastifyBaseLogger): void {
  provider.on("server_error", (ctx, err) => {
    log.error({ event: "server_error", client: clientOf(ctx), err }, "oidc: request failed");
  });
  const refused = (event: string) => (ctx: KoaContextWithOIDC, err: errors.OIDCProviderError) => {
    const { error, error_description, error_detail } = err;
    const normal = error === "access_denied" || error === "login_required";
    log[normal ? "info" : "warn"](
      { event, client: clientOf(ctx), error, error_description: clip(error_description), error_detail },
      "oidc: request refused",
    );
  };
  provider.on("authorization.error", refused("authorization.error"));
  provider.on("grant.error", refused("grant.error"));
  provider.on("end_session.error", refused("end_session.error"));
  provider.on("end_session_confirm.error", refused("end_session_confirm.error"));
}

function clientOf(ctx: KoaContextWithOIDC): string | undefined {
  const known = ctx.oidc?.client?.clientId;
  if (known !== undefined) return known;
  const asked: unknown = ctx.oidc?.params?.["client_id"] ?? ctx.query["client_id"];
  return typeof asked === "string" ? asked.slice(0, 64) : undefined;
}

function endWardFamily(db: Database.Database, claims: Record<string, unknown>, clientId: string): void {
  const sub = claims["sub"];
  const familyId = claims["ward_sid"];
  if (typeof sub !== "string" || typeof familyId !== "string") return;

  db.transaction(() => {
    if (!listFamily(db, familyId).some((row) => row.subject === sub)) return;
    const revoked = revokeFamily(db, familyId, "logout");
    if (revoked === 0) return;
    recordAudit(db, {
      actorKind: "account",
      actorSubject: sub,
      actorLabel: sub,
      action: "session.logout",
      targetKind: "session",
      targetId: familyId,
      detail: { tokensRevoked: revoked, via: "oidc", client: clientId },
    });
  })();
}
