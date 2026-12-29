import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { UserDisabledError, type Accounts, type AuthUser } from "../core/accounts.js";
import { clearedCookie, readCookie, serializeCookie } from "../core/cookie.js";
import { MAX_USERNAME_LENGTH, foldUsername } from "../core/identifiers.js";
import type { Lockout, LockoutAttempt } from "../core/lockout.js";
import { MAX_PASSWORD_LENGTH, PasswordPolicyError } from "../core/password.js";
import { isLocalPath } from "../core/paths.js";
import { AlreadyLinkedError, WardSubjectTakenError, isWardAuthStore } from "../store/types.js";
import type { SessionRecord, WardAuthStore } from "../store/types.js";
import { signInErrorFor, type WardClient, type WardFlowSecrets, type WardIdentity } from "../ward/client.js";
import { WardConfigurationError, WardUnavailableError } from "../ward/errors.js";
import {
  MIN_USERNAME_MAX_LENGTH,
  NoLocalPasswordError,
  NotLinkedError,
  isUsernameMaxLength,
  type UsernameFor,
  type WardIdentities,
} from "../ward/identities.js";
import { crossSite, currentPasswordBody, sameOrigin, tooManyAttempts } from "./http.js";
import type { SessionValidator } from "./session-validator.js";

/**
 * "Sign in with Ward", linking, and the 30-second check, as Fastify routes.
 *
 * Registered by the `wardAuth` plugin when its `ward` option is set; nothing
 * here is used on its own. The routes, under the plugin's `routePrefix`:
 *
 * | route | guard | what |
 * |---|---|---|
 * | `POST /ward/start` | public | sign-in: answers `{ url }` to send the browser to |
 * | `GET /ward/callback` | public | the redirect URI; ends in a `303` to an app page |
 * | `POST /ward/link` | session | link Ward from settings: `{ currentPassword }` → `{ url }`; `409 already_linked` / `no_local_password` |
 * | `POST /ward/reauthenticate` | session | Ward asks for the password again (`prompt=login`): `{ url }` |
 * | `POST /ward/unlink` | session | `{ currentPassword }` → `{ signedOut }`; `409 not_linked` / `no_local_password` |
 * | `POST /ward/set-password` | session | `204`; `403 reauthentication_required` |
 * | `POST /ward/logout` | session | ends the session here: `{ url }` of Ward's end-session, or `null` |
 *
 * ## Why the starts are POSTs that answer a URL
 *
 * A link changes the account, so it must not be reachable by a cross-site
 * `GET`. A `POST` under the plugin's same-origin check is not, and answering
 * the URL (rather than redirecting a `fetch`) lets the hook show an error —
 * `ward_unavailable` — without the person leaving the page.
 *
 * ## The flow cookie
 *
 * `<cookieName>_ward`: `state`, `nonce`, the PKCE verifier, the mode, and for
 * a link the hash of the session that asked. `HttpOnly`, `SameSite=Lax` (it
 * must survive the top-level navigation back from Ward), `Path=` the callback
 * path so no other request carries it, ten minutes, and cleared by the
 * callback whatever the outcome. One flow at a time per browser: starting a
 * second overwrites the first, whose callback then fails as
 * `invalid_callback`. A callback carrying the flow cookie more than once
 * reads no flow and fails the same way: the browser's order cannot say which
 * copy is the library's (`core/cookie.ts`).
 *
 * A link callback must arrive with **the same session** that started it.
 * Without that, an attacker could start a link on their own account and get
 * the victim's browser to finish it, linking the victim's Ward account to the
 * attacker's local user.
 *
 * ## Linking and unlinking ask for the password (1.0.0)
 *
 * A link is a lasting way into the account, and an unlink takes one away, so
 * both ask for the account's current local password, as a password change
 * does: `{ currentPassword }`, `400 invalid_request` without it,
 * `401 invalid_credentials` when it is wrong, under the same password-change
 * budget as `POST <prefix>/password` and `POST /ward/set-password`. A user
 * with no local password has none to give: link answers `409 already_linked`
 * for a user created from Ward (who is linked) and `409 no_local_password`
 * otherwise, unlink `409 no_local_password`, before any body is read.
 *
 * The link callback finishes a link only for a start that `POST /ward/link`
 * holds in memory after the password: for the same session, once, within ten
 * minutes. Any other link callback lands as `invalid_callback`.
 *
 * ## Where the callback sends the browser
 *
 * - sign-in: `returnTo` (a same-origin path the start named) or
 *   `afterSignInPath`; on failure `loginPath?ward_error=<code>`, plus
 *   `&ward_return_to=<returnTo>` when the start named one (0.7.0), so the
 *   login page can try again to the same place. The path is checked with
 *   `isLocalPath` again on the way out, and a callback without a readable flow
 *   cookie has none to carry;
 * - link: `settingsPath?ward=linked`, or `settingsPath?ward_error=<code>`;
 * - reauthenticate: `settingsPath?ward=reauthenticated`, or the error.
 *
 * Anything unexpected after the code exchange (the store failing, an app's
 * `roleFor` or `usernameFor` throwing) is logged and lands on the same error page with
 * `ward_error=sign_in_failed`, never a raw `500` on a top-level navigation.
 *
 * The codes are stable and the React hooks expose them; the app writes the
 * words.
 *
 * ## Setting a first local password
 *
 * A user created from Ward has no local password. Setting one needs a
 * **reauthentication** in the last ten minutes, recorded on the session, and
 * nothing else counts: not a Ward sign-in, however recent. `POST /ward/start`
 * is public, and with a live Ward session Ward answers it without asking for
 * anything, so "signed in with Ward a minute ago" proves nothing about who is
 * at the keyboard.
 *
 * A reauthentication is the `reauthenticate` round trip, which asks Ward for
 * `prompt=login`. Ward then makes the person type their password even with a
 * live Ward session. The callback does not take that on trust: the ID token
 * must carry `auth_time` no more than two minutes before its own `iat` (both
 * Ward's clock), or the round trip fails as `invalid_callback`. Only then is
 * the session stamped.
 */

/** The `ward` option of `wardAuth`. */
export interface WardSignInOptions {
  /** From `createWardClient(wardClientOptionsFromEnv())`. */
  client: WardClient;
  /**
   * The app's login page, as the browser sees it (e.g. `/myapp/login`). A
   * failed sign-in lands here with `?ward_error=<code>`.
   */
  loginPath: string;
  /**
   * The account settings page, as the browser sees it. Link and
   * reauthentication results land here with `?ward=` or `?ward_error=`.
   */
  settingsPath: string;
  /** Where a successful sign-in lands when the start named no `returnTo`. */
  afterSignInPath: string;
  /**
   * The role a user created by a first Ward sign-in starts with, from the
   * grant's role (`ward_role`). Identity by default. After creation the app's
   * row is the only truth; Ward's role is never written back.
   */
  roleFor?: (wardRole: string) => string;
  /**
   * The username a user created by a first Ward sign-in starts with, shaped
   * by the app from Ward's `preferred_username` (`username`) and the subject:
   * lower-cased, say, for an app that stores names in lower case. Identity by
   * default. A taken result is suffixed (`-2`, `-3`, …); one that fails the
   * library's own username policy becomes `ward-user`. A hook that throws
   * lands the sign-in on `loginPath?ward_error=sign_in_failed`. Runs only when
   * a user is created, never for one already linked.
   */
  usernameFor?: UsernameFor;
  /**
   * The longest username the app stores, 10 to 256 (the default). Every name
   * a first Ward sign-in tries fits it, suffixes included: a hook that cuts
   * to 16 needs `usernameMaxLength: 16`, or `name-2` comes out 18 long.
   */
  usernameMaxLength?: number;
  /** Defaults to `createWardIdentities({ accounts })`. */
  identities?: WardIdentities;
}

/**
 * A user with no local password may set one this long after a verified Ward
 * reauthentication (`POST /ward/reauthenticate`). A plain Ward sign-in does
 * not count.
 */
export const FRESH_SIGN_IN_SECONDS = 10 * 60;

/**
 * A reauthentication counts when Ward says the password was typed at most
 * this long before it issued the ID token.
 */
export const REAUTHENTICATION_MAX_AGE_SECONDS = 120;

const AUTH_TIME_SKEW_SECONDS = 5;

/**
 * Whether the ID token proves a password typed for this round trip: an
 * `auth_time`, and an `iat`, no more than two minutes apart. A token without
 * `auth_time` (Ward sends it only for `prompt=login` or `max_age`) never
 * counts.
 */
export function isFreshReauthentication(identity: Pick<WardIdentity, "authTime" | "issuedAt">): boolean {
  const { authTime, issuedAt } = identity;
  if (authTime === undefined || issuedAt === undefined) return false;
  const age = issuedAt - authTime;
  return age >= -AUTH_TIME_SKEW_SECONDS && age <= REAUTHENTICATION_MAX_AGE_SECONDS;
}

const FLOW_MAX_AGE_SECONDS = 10 * 60;

const MAX_PENDING_LINKS = 1000;

type FlowMode = "sign_in" | "link" | "reauthenticate";

interface Flow extends WardFlowSecrets {
  mode: FlowMode;
  /** The session that started a link or reauthentication. */
  sessionIdHash?: string;
  returnTo?: string;
  startedAt: number;
}

export interface WardRoutesContext {
  accounts: Accounts;
  identities: WardIdentities;
  ward: Required<Pick<WardSignInOptions, "client" | "loginPath" | "settingsPath" | "afterSignInPath">> &
    Pick<WardSignInOptions, "roleFor" | "usernameFor" | "usernameMaxLength">;
  publicOrigin: string;
  cookieName: string;
  secure: boolean;
  now: () => number;
  lockout: Lockout;
  lockoutKey(request: FastifyRequest): string;
  /** A `Set-Cookie` value for a new or renewed session. */
  sessionCookie(token: string, expiresAt: number): string;
}

/** Check the `ward` option at boot. Every path is a browser path on the app's origin. */
export function validateWardOptions(ward: WardSignInOptions, cookiePath: string, routePrefix: string): void {
  for (const name of ["loginPath", "settingsPath", "afterSignInPath"] as const) {
    if (!isLocalPath(ward[name])) {
      throw new TypeError(`wardAuth: ward.${name} must be a path on the app's origin, like "/myapp/login"`);
    }
  }
  if (ward.usernameFor !== undefined && typeof ward.usernameFor !== "function") {
    throw new TypeError("wardAuth: ward.usernameFor must be a function");
  }
  if (ward.usernameMaxLength !== undefined && !isUsernameMaxLength(ward.usernameMaxLength)) {
    throw new TypeError(
      `wardAuth: ward.usernameMaxLength must be a whole number from ${MIN_USERNAME_MAX_LENGTH} to ${MAX_USERNAME_LENGTH}`,
    );
  }
  const callback = new URL(ward.client.redirectUri).pathname;
  const expectedTail = `${routePrefix}/ward/callback`;
  const underCookiePath =
    callback === cookiePath || callback.startsWith(cookiePath.endsWith("/") ? cookiePath : `${cookiePath}/`);
  if (!callback.endsWith(expectedTail) || !underCookiePath) {
    throw new TypeError(
      `wardAuth: WARD_OIDC_REDIRECT_URI's path is ${callback}; it must end in ${expectedTail} ` +
        `and sit under the cookie path ${cookiePath}, i.e. be the plugin's callback route ` +
        `as the browser reaches it through the app's API prefix.`,
    );
  }
}

/**
 * The 30-second check, as the guard's first session validator.
 *
 * Local sessions return at once and never call Ward. A Ward-originated one is
 * checked against `POST /session-status` through the client's 30-second
 * cache. **Fails closed**: Ward unreachable, a timeout or a malformed answer
 * refuses the request with `ward_unavailable` (the session row stays, so it
 * works again when Ward is back); a `401` refuses with `ward_misconfigured`
 * and logs which settings to check; a Ward session that has ended ends this
 * one too.
 *
 * `ward` is `undefined` when the app runs without Ward configured. Its
 * Ward-originated sessions are then refused as `ward_unavailable`: nothing can
 * vouch for them, and letting them through would turn "Ward is not
 * configured" into "revocation is off".
 */
export function wardSessionValidator(
  ward: { client: WardClient; identities: WardIdentities } | undefined,
): SessionValidator {
  return async (resolved, request) => {
    const { session, user } = resolved;
    if (session.origin !== "ward" || session.wardSid === null) return { ok: true };
    if (ward === undefined) return { ok: false, reason: "ward_unavailable" };

    const subject = await ward.identities.subjectOf(user.id);
    if (subject === undefined) {
      return { ok: false, reason: "ward_session_ended", endSession: true };
    }

    try {
      const status = await ward.client.checkSession(session.wardSid, subject);
      return status.active ? { ok: true } : { ok: false, reason: "ward_session_ended", endSession: true };
    } catch (error) {
      if (error instanceof WardConfigurationError) {
        request.log.error({ err: error }, error.message);
        return { ok: false, reason: "ward_misconfigured" };
      }
      if (error instanceof WardUnavailableError) {
        request.log.warn({ err: error }, "Ward session check failed; refusing the session");
        return { ok: false, reason: "ward_unavailable" };
      }
      throw error;
    }
  };
}

/** What `/session` (and the sign-in answers) say about Ward. */
export async function wardStatusFor(
  identities: WardIdentities | undefined,
  user: AuthUser | null,
): Promise<{ enabled: boolean; linked: boolean }> {
  if (identities === undefined) return { enabled: false, linked: false };
  if (user === null) return { enabled: true, linked: false };
  return { enabled: true, linked: (await identities.subjectOf(user.id)) !== undefined };
}

export function registerWardRoutes(routes: FastifyInstance, context: WardRoutesContext): void {
  const { accounts, identities, ward, publicOrigin, now } = context;
  const client = ward.client;
  const store = accounts.store as WardAuthStore;
  if (!isWardAuthStore(store)) {
    throw new TypeError("wardAuth: the ward option needs a store with the Ward methods");
  }
  const flowCookieName = `${context.cookieName}_ward`;
  const flowCookiePath = new URL(client.redirectUri).pathname;

  const pendingLinks = new Map<string, { sessionIdHash: string; expiresAt: number }>();

  function holdLink(state: string, sessionIdHash: string): void {
    const at = now();
    for (const [held, pending] of pendingLinks) {
      if (pending.expiresAt <= at) pendingLinks.delete(held);
    }
    if (pendingLinks.size >= MAX_PENDING_LINKS) {
      const oldest = pendingLinks.keys().next();
      if (oldest.done !== true) pendingLinks.delete(oldest.value);
    }
    pendingLinks.set(state, { sessionIdHash, expiresAt: at + FLOW_MAX_AGE_SECONDS * 1000 });
  }

  function takeLink(flow: Flow): boolean {
    const pending = pendingLinks.get(flow.state);
    if (pending === undefined) return false;
    pendingLinks.delete(flow.state);
    return pending.expiresAt > now() && pending.sessionIdHash === flow.sessionIdHash;
  }

  function flowCookie(flow: Flow): string {
    return serializeCookie({
      name: flowCookieName,
      value: Buffer.from(JSON.stringify(flow), "utf8").toString("base64url"),
      path: flowCookiePath,
      maxAgeSeconds: FLOW_MAX_AGE_SECONDS,
      secure: context.secure,
    });
  }

  function readFlow(request: FastifyRequest): Flow | undefined {
    const raw = readCookie(request.headers.cookie, flowCookieName);
    if (raw === undefined) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    } catch {
      return undefined;
    }
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const flow = parsed as Partial<Flow>;
    const strings = [flow.state, flow.nonce, flow.codeVerifier];
    if (!strings.every((value) => typeof value === "string" && value.length > 0)) return undefined;
    if (flow.mode !== "sign_in" && flow.mode !== "link" && flow.mode !== "reauthenticate") {
      return undefined;
    }
    if (typeof flow.startedAt !== "number") return undefined;
    if (now() - flow.startedAt > FLOW_MAX_AGE_SECONDS * 1000) return undefined;
    if (flow.returnTo !== undefined && !isLocalPath(flow.returnTo)) return undefined;
    return flow as Flow;
  }

  async function start(
    reply: FastifyReply,
    mode: FlowMode,
    extra: { sessionIdHash?: string; returnTo?: string },
  ): Promise<FastifyReply> {
    let started: Awaited<ReturnType<WardClient["startAuthorization"]>>;
    try {
      started = await client.startAuthorization(mode === "reauthenticate" ? { prompt: "login" } : {});
    } catch (error) {
      return wardDown(reply, error);
    }
    const flow: Flow = { ...started.flow, mode, startedAt: now(), ...extra };
    if (mode === "link" && extra.sessionIdHash !== undefined) holdLink(flow.state, extra.sessionIdHash);
    reply.header("set-cookie", flowCookie(flow));
    reply.header("cache-control", "no-store");
    return reply.code(200).send({ url: started.url });
  }

  function wardDown(reply: FastifyReply, error: unknown): FastifyReply {
    if (error instanceof WardConfigurationError) {
      reply.log.error({ err: error }, error.message);
      return reply.code(503).send({ error: "ward_misconfigured" });
    }
    if (error instanceof WardUnavailableError) {
      reply.log.warn({ err: error }, "Ward is unreachable");
      return reply.code(503).send({ error: "ward_unavailable" });
    }
    throw error;
  }

  function landFailure(reply: FastifyReply, flow: Flow, code: string): FastifyReply {
    if (flow.mode !== "sign_in") return land(reply, ward.settingsPath, { ward_error: code });
    const query: Record<string, string> = { ward_error: code };
    if (flow.returnTo !== undefined && isLocalPath(flow.returnTo)) {
      query["ward_return_to"] = flow.returnTo;
    }
    return land(reply, ward.loginPath, query);
  }

  function land(reply: FastifyReply, path: string, query: Record<string, string>): FastifyReply {
    const target = new URL(path, publicOrigin);
    for (const [name, value] of Object.entries(query)) target.searchParams.set(name, value);
    return reply
      .code(303)
      .header("location", target.href)
      .header("cache-control", "no-store")
      .header("referrer-policy", "no-referrer")
      .send();
  }

  async function startSession(reply: FastifyReply, userId: string, wardSid: string, idToken: string): Promise<string> {
    const { token, session } = await accounts.startSession(userId, { origin: "ward", wardSid });
    await store.setSessionWardIdToken(session.idHash, idToken);
    reply.header("set-cookie", context.sessionCookie(token, session.expiresAt));
    return session.idHash;
  }

  /** For an answer that has ended its session: takes the guard's renewal off it. Any other cookie on it stays. */
  function dropSessionCookie(reply: FastifyReply): void {
    const cookies = [reply.getHeader("set-cookie") ?? []].flat().map(String);
    const others = cookies.filter((cookie) => !cookie.startsWith(`${context.cookieName}=`));
    reply.removeHeader("set-cookie");
    if (others.length > 0) reply.header("set-cookie", others);
  }

  async function currentSession(
    request: FastifyRequest,
  ): Promise<{ token: string; user: AuthUser; session: SessionRecord } | undefined> {
    const token = readCookie(request.headers.cookie, context.cookieName);
    if (token === undefined) return undefined;
    const resolved = await accounts.resolveSession(token);
    return resolved === undefined ? undefined : { token, ...resolved };
  }

  routes.post("/ward/start", async (request, reply) => {
    if (!sameOrigin(request, publicOrigin)) return crossSite(reply);
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (typeof body !== "object" || body === null) {
      return reply.code(400).send({ error: "invalid_request" });
    }
    const returnTo = body["returnTo"];
    if (returnTo !== undefined && (typeof returnTo !== "string" || !isLocalPath(returnTo))) {
      return reply.code(400).send({ error: "invalid_request" });
    }
    return start(reply, "sign_in", returnTo === undefined ? {} : { returnTo });
  });

  async function passwordRefusal(
    request: FastifyRequest,
    user: AuthUser,
    attempt: LockoutAttempt,
  ): Promise<{ status: 400 | 401; error: "invalid_request" | "invalid_credentials" } | undefined> {
    const body = currentPasswordBody(request.body);
    if (body === undefined) return { status: 400, error: "invalid_request" };
    const account = foldUsername(user.username);
    if (!(await accounts.checkPassword(user.id, body.currentPassword))) {
      attempt.fail(account);
      return { status: 401, error: "invalid_credentials" };
    }
    attempt.succeed(account);
    return undefined;
  }

  routes.post("/ward/link", async (request, reply) => {
    if (!sameOrigin(request, publicOrigin)) return crossSite(reply);
    const auth = request.auth;
    if (auth === null) return reply.code(401).send({ error: "unauthorized" });

    const gate = context.lockout.reserveAttempt({ surface: "change_password", address: context.lockoutKey(request) });
    if (!gate.allowed) return tooManyAttempts(reply, gate.retryAfterSeconds);
    const { attempt } = gate;

    try {
      if ((await identities.subjectOf(auth.user.id)) !== undefined) {
        return reply.code(409).send({ error: "already_linked" });
      }
      if (!auth.user.hasPassword) return reply.code(409).send({ error: "no_local_password" });
      const refusal = await passwordRefusal(request, auth.user, attempt);
      if (refusal !== undefined) return reply.code(refusal.status).send({ error: refusal.error });
      return await start(reply, "link", { sessionIdHash: auth.session.idHash });
    } finally {
      attempt.release();
    }
  });

  routes.post("/ward/reauthenticate", async (request, reply) => {
    if (!sameOrigin(request, publicOrigin)) return crossSite(reply);
    const auth = request.auth;
    if (auth === null) return reply.code(401).send({ error: "unauthorized" });
    if ((await identities.subjectOf(auth.user.id)) === undefined) {
      return reply.code(409).send({ error: "not_linked" });
    }
    return start(reply, "reauthenticate", { sessionIdHash: auth.session.idHash });
  });

  routes.get("/ward/callback", async (request, reply) => {
    reply.header("set-cookie", clearedCookie(flowCookieName, flowCookiePath, context.secure));
    const flow = readFlow(request);
    if (flow === undefined) return land(reply, ward.loginPath, { ward_error: "invalid_callback" });

    const rawUrl = request.raw.url ?? "";
    const search = rawUrl.includes("?") ? rawUrl.slice(rawUrl.indexOf("?")) : "";

    let identity;
    try {
      identity = await client.finishAuthorization(search, flow);
    } catch (error) {
      const failure = signInErrorFor(error);
      if (failure.code === "ward_misconfigured") request.log.error({ err: failure }, failure.message);
      else if (failure.code === "ward_unavailable" || failure.code === "ward_error") {
        request.log.warn({ err: failure }, failure.message);
      }
      return landFailure(reply, flow, failure.code);
    }

    try {
      return await finishCallback(request, reply, flow, identity);
    } catch (error) {
      request.log.error({ err: error }, "Ward callback failed after the code exchange");
      return landFailure(reply, flow, "sign_in_failed");
    }
  });

  async function finishCallback(
    request: FastifyRequest,
    reply: FastifyReply,
    flow: Flow,
    identity: WardIdentity,
  ): Promise<FastifyReply> {
    if (flow.mode === "sign_in") {
      let user: AuthUser;
      try {
        ({ user } = await identities.userForSignIn(identity, ward.roleFor, ward.usernameFor, ward.usernameMaxLength));
      } catch (error) {
        if (error instanceof UserDisabledError) return landFailure(reply, flow, "access_denied");
        throw error;
      }
      const previous = readCookie(request.headers.cookie, context.cookieName);
      if (previous !== undefined) await accounts.endSession(previous);
      await accounts.deleteExpiredSessions();
      await startSession(reply, user.id, identity.wardSid, identity.idToken);
      return land(reply, flow.returnTo ?? ward.afterSignInPath, {});
    }

    const current = await currentSession(request);
    if (current === undefined || current.session.idHash !== flow.sessionIdHash) {
      return land(reply, ward.settingsPath, { ward_error: "unauthorized" });
    }

    if (flow.mode === "link") {
      if (!takeLink(flow)) {
        request.log.warn("Ward link refused: no link start that carried the password is waiting for this callback");
        return land(reply, ward.settingsPath, { ward_error: "invalid_callback" });
      }
      try {
        await identities.link(current.user.id, identity.subject);
      } catch (error) {
        if (error instanceof AlreadyLinkedError || error instanceof WardSubjectTakenError) {
          return land(reply, ward.settingsPath, { ward_error: error.code });
        }
        throw error;
      }
      return land(reply, ward.settingsPath, { ward: "linked" });
    }

    if ((await identities.subjectOf(current.user.id)) !== identity.subject) {
      return land(reply, ward.settingsPath, { ward_error: "ward_account_mismatch" });
    }
    if (!isFreshReauthentication(identity)) {
      request.log.warn(
        { authTime: identity.authTime ?? null, issuedAt: identity.issuedAt ?? null },
        "Ward reauthentication refused: the ID token does not show a password typed for it",
      );
      return land(reply, ward.settingsPath, { ward_error: "invalid_callback" });
    }
    await accounts.endSession(current.token);
    const idHash = await startSession(reply, current.user.id, identity.wardSid, identity.idToken);
    await store.setSessionReauthenticatedAt(idHash, now());
    return land(reply, ward.settingsPath, { ward: "reauthenticated" });
  }

  routes.post("/ward/unlink", async (request, reply) => {
    if (!sameOrigin(request, publicOrigin)) return crossSite(reply);
    const auth = request.auth;
    if (auth === null) return reply.code(401).send({ error: "unauthorized" });

    const gate = context.lockout.reserveAttempt({ surface: "change_password", address: context.lockoutKey(request) });
    if (!gate.allowed) return tooManyAttempts(reply, gate.retryAfterSeconds);
    const { attempt } = gate;

    try {
      if ((await identities.subjectOf(auth.user.id)) === undefined) {
        return reply.code(409).send({ error: "not_linked" });
      }
      if (!auth.user.hasPassword) return reply.code(409).send({ error: "no_local_password" });
      const refusal = await passwordRefusal(request, auth.user, attempt);
      if (refusal !== undefined) return reply.code(refusal.status).send({ error: refusal.error });

      try {
        await identities.unlink(auth.user.id);
      } catch (error) {
        if (error instanceof NoLocalPasswordError || error instanceof NotLinkedError) {
          return reply.code(409).send({ error: error.code });
        }
        throw error;
      }
      const signedOut = auth.session.origin === "ward";
      if (signedOut) dropSessionCookie(reply);
      return reply.code(200).send({ signedOut });
    } finally {
      attempt.release();
    }
  });

  routes.post("/ward/set-password", async (request, reply) => {
    if (!sameOrigin(request, publicOrigin)) return crossSite(reply);
    const auth = request.auth;
    if (auth === null) return reply.code(401).send({ error: "unauthorized" });

    const address = context.lockoutKey(request);
    const gate = context.lockout.reserveAttempt({ surface: "change_password", address });
    if (!gate.allowed) return tooManyAttempts(reply, gate.retryAfterSeconds);
    const { attempt } = gate;

    try {
      const body = setPasswordBody(request.body);
      if (body === undefined) return reply.code(400).send({ error: "invalid_request" });

      if (auth.user.hasPassword) {
        if (body.currentPassword === undefined) {
          return reply.code(400).send({ error: "invalid_request" });
        }
        const account = foldUsername(auth.user.username);
        const changed = await accounts.changePassword(
          auth.user.id,
          body.currentPassword,
          body.newPassword,
          auth.session.idHash,
        );
        if (!changed) {
          attempt.fail(account);
          return reply.code(401).send({ error: "invalid_credentials" });
        }
        attempt.succeed(account);
        return reply.code(204).send();
      }

      const reauthenticatedAt = await store.findSessionReauthenticatedAt(auth.session.idHash);
      const age = reauthenticatedAt === undefined ? undefined : now() - reauthenticatedAt;
      const fresh = age !== undefined && age >= 0 && age <= FRESH_SIGN_IN_SECONDS * 1000;
      if (!fresh) return reply.code(403).send({ error: "reauthentication_required" });
      await accounts.setPassword(auth.user.id, body.newPassword, auth.session.idHash);
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof PasswordPolicyError) return reply.code(400).send({ error: error.code });
      throw error;
    } finally {
      attempt.release();
    }
  });

  routes.post("/ward/logout", async (request, reply) => {
    if (!sameOrigin(request, publicOrigin)) return crossSite(reply);
    const auth = request.auth;
    if (auth === null) return reply.code(401).send({ error: "unauthorized" });

    const idToken =
      auth.session.origin === "ward" ? await store.findSessionWardIdToken(auth.session.idHash) : undefined;
    let url: string | null = null;
    if (idToken !== undefined) {
      try {
        url = await client.endSessionUrl(idToken);
      } catch (error) {
        return wardDown(reply, error);
      }
    }
    await accounts.endSessionByIdHash(auth.session.idHash);
    dropSessionCookie(reply);
    reply.header("cache-control", "no-store");
    return reply.code(200).send({ url });
  });
}

function setPasswordBody(body: unknown): { newPassword: string; currentPassword?: string } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { newPassword, currentPassword } = body as Record<string, unknown>;
  if (typeof newPassword !== "string" || newPassword.length === 0) return undefined;
  if (currentPassword === undefined || currentPassword === null) return { newPassword };
  if (typeof currentPassword !== "string") return undefined;
  if (currentPassword.length === 0 || currentPassword.length > MAX_PASSWORD_LENGTH) return undefined;
  return { newPassword, currentPassword };
}
