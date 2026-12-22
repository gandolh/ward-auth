import { ANSWER_TIMEOUT_MS } from "./lib/api.js";

export const CONSOLE_API_BASE = "/ward-api/console";

export interface ConsoleSessionView {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  idleTimeoutSeconds: number;
}

export interface AppView {
  slug: string;
  name: string;
  publicRegistration: boolean;
  baselineRole: string | null;
  createdAt: string;
  updatedAt: string;
  oidc: OidcClientView;
}

export interface OidcClientView {
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  jwks: { keys: Record<string, unknown>[] } | null;
}

export interface OidcClientInput {
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  jwks: unknown;
}

export interface AccountView {
  subject: string;
  username: string;
  email: string | null;
  emailVerified: boolean;
  disabled: boolean;
  disabledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GrantView {
  subject: string;
  appSlug: string;
  role: string;
  grantedAt: string;
  grantedBy: string;
}

export interface AccountListResult {
  accounts: AccountView[];
  total: number;
}

export interface AccountDetailResult {
  account: AccountView;
  grants: GrantView[];
  liveSessions: number;
}

export interface AppDetailResult {
  app: AppView;
  grantCount: number;
}

export interface GrantWriteResult {
  grant: GrantView;
  created: boolean;
}

export interface GrantRevokeResult {
  removed: number;
  roles: string[];
}

export interface DisableResult {
  account: AccountView;
  sessionsRevoked: number;
}

export interface EnableResult {
  account: AccountView;
  changed: boolean;
}

export interface RenameResult {
  account: AccountView;
  changed: boolean;
}

export interface AccountDeleteResult {
  deleted: string;
  username: string;
  grantsRevoked: number;
  sessionsRevoked: number;
}

export interface PasswordRotateResult {
  subject: string;
  sessionsRevoked: number;
}

export interface AppPatch {
  name?: string;
  publicRegistration?: boolean;
  baselineRole?: string | null;
}

export interface NewApp {
  slug: string;
  name: string;
  publicRegistration?: boolean;
  baselineRole?: string;
}

export interface AuditRowView {
  id: number;
  at: string;
  actorKind: "superuser" | "account" | "system";
  actorSubject: string | null;
  actorLabel: string;
  action: string;
  targetKind: "user" | "app" | "grant" | "session" | "token" | null;
  targetId: string | null;
  detail: unknown;
}

export interface AuditQuery {
  actorSubject?: string;
  actorKind?: "superuser" | "account" | "system";
  actorLabel?: string;
  targetKind?: "user" | "app" | "grant" | "session" | "token";
  targetId?: string;
  action?: string;
  beforeId?: number;
  limit?: number;
}

export interface AuditListResult {
  entries: AuditRowView[];
  total: number;
  nextBeforeId: number | null;
}

export interface SessionView {
  familyId: string;
  issuedAt: string;
  expiresAt: string;
  usedAt: string | null;
}

export interface SessionListResult {
  sessions: SessionView[];
  total: number;
}

export interface SessionRevokeResult {
  subject: string;
  familyId: string;
  revoked: number;
  changed: boolean;
}

export interface SessionRevokeAllResult {
  subject: string;
  revoked: number;
  tokensRevoked: number;
  changed: boolean;
}

export class ConsoleApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;

  constructor(status: number, code: string, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "ConsoleApiError";
    this.status = status;
    this.code = code;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isMissingEndpoint(): boolean {
    return this.status === 404 && this.code === "not_found";
  }
}

export function describeConsoleError(status: number, code: string): string {
  switch (code) {
    case "app_exists":
      return "That slug is already registered. Slugs are permanent. Pick another.";
    case "app_not_found":
      return "No app is registered under that slug.";
    case "baseline_role_required":
      return "An app open to public registration has to say what a stranger gets. Name a baseline role in the same step.";
    case "baseline_role_requires_open":
      return "A baseline role only means something on an app that is open to public registration. Open the app in the same step, or leave the role unset.";

    case "invalid_redirect_uri":
      return "A redirect URI must be an absolute https URL, or http on localhost for a dev server, with no fragment.";
    case "invalid_post_logout_redirect_uri":
      return "A sign-out return URI must be an absolute https URL, or http on localhost, with no fragment.";
    case "invalid_client_key":
      return "That is not a public Ed25519 JWK. Paste the JSON line `npm run oidc-client-key` printed.";
    case "private_key_not_public":
      return 'That key includes its private part ("d"). Ward must never hold it. Treat the key as leaked, generate a new pair, and paste only the public line.';

    case "grant_target_missing":
      return "The account or the app was removed while the grant was being written. Reload and check both ends.";

    case "account_not_found":
      return "No account exists with that subject.";
    case "username_taken":
      return "That username is taken, in any casing. Ward folds case and Unicode form before comparing.";
    case "password_too_short":
      return "The password is shorter than Ward's minimum of 8 characters.";
    case "password_too_long":
      return "The password is longer than Ward accepts.";

    case "invalid_request":
      return "Ward refused the request as malformed. Check the fields and try again.";
    case "unauthorized":
      return "The console session is not valid any more. Sign in again.";
    case "internal":
      return "Ward failed while handling the request. Check the service log.";
    case "network":
      return "The request never reached Ward. Check that the service is running.";
    case "no_answer":
      return "Ward didn't answer. Check that the service is running.";
    case "change_unanswered":
      return "Ward didn't answer, so the change may have been made. Check what is there before you try again.";
    case "malformed_response":
      return "Ward answered with something this console could not read.";
    default:
      break;
  }

  switch (status) {
    case 400:
      return "Both a username and a password are required.";
    case 401:
      return "Those credentials were refused.";
    case 404:
      return "Ward has no route at that address. This console expects a newer version of the API.";
    case 429:
      return "Too many failed attempts from this address. Wait for the lockout to clear.";
    default:
      return `Ward answered ${String(status)} and this console does not recognise the reason.`;
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ConsoleApi {
  login(credentials: { username: string; password: string }): Promise<ConsoleSessionView>;
  logout(): Promise<void>;
  session(): Promise<ConsoleSessionView>;

  listApps(): Promise<AppView[]>;
  getApp(slug: string): Promise<AppDetailResult>;
  createApp(input: NewApp): Promise<AppView>;
  patchApp(slug: string, patch: AppPatch): Promise<AppView>;
  deleteApp(slug: string): Promise<{ deleted: string; grantsRevoked: number }>;
  setOidcClient(slug: string, input: OidcClientInput): Promise<AppView>;

  grantsForSubject(subject: string): Promise<GrantView[]>;
  grantsForApp(slug: string): Promise<GrantView[]>;
  addGrant(target: { subject: string; appSlug: string; role: string }): Promise<GrantWriteResult>;
  revokeGrant(target: { subject: string; appSlug: string; role?: string }): Promise<GrantRevokeResult>;

  listAccounts(page?: { limit?: number; offset?: number }): Promise<AccountListResult>;
  getAccount(subject: string): Promise<AccountDetailResult>;
  createAccount(input: { username: string; password: string }): Promise<AccountView>;
  disableAccount(subject: string): Promise<DisableResult>;
  enableAccount(subject: string): Promise<EnableResult>;
  setPassword(subject: string, password: string): Promise<PasswordRotateResult>;
  renameAccount(subject: string, username: string): Promise<RenameResult>;
  deleteAccount(subject: string): Promise<AccountDeleteResult>;

  listSessions(subject: string): Promise<SessionListResult>;
  revokeSession(subject: string, familyId: string): Promise<SessionRevokeResult>;
  revokeAllSessions(subject: string): Promise<SessionRevokeAllResult>;

  listAudit(query?: AuditQuery): Promise<AuditListResult>;
}

function queryString(query: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const text = String(value);
    if (text === "") continue;
    params.set(key, text);
  }
  const encoded = params.toString();
  return encoded === "" ? "" : `?${encoded}`;
}

function retryAfter(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  if (header === null) return undefined;
  const seconds = Number(header.trim());
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function errorCode(body: unknown, status: number): string {
  if (typeof body === "object" && body !== null) {
    const field: unknown = (body as { error?: unknown }).error;
    if (typeof field === "string" && field !== "" && !field.includes(" ")) return field;
  }
  return status === 404 ? "not_found" : `http_${String(status)}`;
}

export function createConsoleApi(fetchImpl?: FetchLike): ConsoleApi {
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  async function call<T>(path: string, init: Omit<RequestInit, "body"> & { body?: unknown } = {}): Promise<T> {
    const { body, ...rest } = init;
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";

    const signal = AbortSignal.timeout(ANSWER_TIMEOUT_MS);
    // signing in and out change nothing on record
    const changes = (rest.method ?? "GET") !== "GET" && path !== "/login" && path !== "/logout";
    const unanswered = (): ConsoleApiError => {
      const code = changes ? "change_unanswered" : signal.aborted ? "no_answer" : "network";
      return new ConsoleApiError(0, code, describeConsoleError(0, code));
    };

    let response: Response;
    let text = "";
    try {
      response = await doFetch(`${CONSOLE_API_BASE}${path}`, {
        ...rest,
        signal,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      // the limit can also run out between the headers and the body
      if (response.status !== 204) text = await response.text();
    } catch {
      throw unanswered();
    }

    if (response.status === 204) return undefined as T;

    let parsed: unknown;
    if (text === "") {
      parsed = undefined;
    } else {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (response.ok) {
          throw new ConsoleApiError(
            response.status,
            "malformed_response",
            describeConsoleError(response.status, "malformed_response"),
          );
        }
        parsed = undefined;
      }
    }

    if (!response.ok) {
      const code = errorCode(parsed, response.status);
      throw new ConsoleApiError(
        response.status,
        code,
        describeConsoleError(response.status, code),
        retryAfter(response),
      );
    }

    return parsed as T;
  }

  return {
    async login(credentials) {
      const result = await call<{ session: ConsoleSessionView }>("/login", {
        method: "POST",
        body: credentials,
      });
      return result.session;
    },

    async logout() {
      await call<void>("/logout", { method: "POST" });
    },

    async session() {
      const result = await call<{ session: ConsoleSessionView }>("/session");
      return result.session;
    },

    async listApps() {
      const result = await call<{ apps: AppView[] }>("/apps");
      return result.apps;
    },

    getApp(slug) {
      return call<AppDetailResult>(`/apps/${encodeURIComponent(slug)}`);
    },

    async createApp(input) {
      const result = await call<{ app: AppView }>("/apps", { method: "POST", body: input });
      return result.app;
    },

    async patchApp(slug, patch) {
      const result = await call<{ app: AppView }>(`/apps/${encodeURIComponent(slug)}`, {
        method: "PATCH",
        body: patch,
      });
      return result.app;
    },

    deleteApp(slug) {
      return call<{ deleted: string; grantsRevoked: number }>(`/apps/${encodeURIComponent(slug)}`, {
        method: "DELETE",
      });
    },

    async setOidcClient(slug, input) {
      const result = await call<{ app: AppView }>(`/apps/${encodeURIComponent(slug)}/oidc`, {
        method: "PUT",
        body: input,
      });
      return result.app;
    },

    async grantsForSubject(subject) {
      const result = await call<{ grants: GrantView[] }>(`/grants${queryString({ subject })}`);
      return result.grants;
    },

    async grantsForApp(slug) {
      const result = await call<{ grants: GrantView[] }>(`/grants${queryString({ app: slug })}`);
      return result.grants;
    },

    addGrant(target) {
      return call<GrantWriteResult>("/grants", { method: "POST", body: target });
    },

    revokeGrant(target) {
      return call<GrantRevokeResult>("/grants", { method: "DELETE", body: target });
    },

    listAccounts(page = {}) {
      return call<AccountListResult>(`/accounts${queryString({ ...page })}`);
    },

    getAccount(subject) {
      return call<AccountDetailResult>(`/accounts/${encodeURIComponent(subject)}`);
    },

    async createAccount(input) {
      const result = await call<{ account: AccountView }>("/accounts", {
        method: "POST",
        body: input,
      });
      return result.account;
    },

    disableAccount(subject) {
      return call<DisableResult>(`/accounts/${encodeURIComponent(subject)}/disable`, {
        method: "POST",
      });
    },

    enableAccount(subject) {
      return call<EnableResult>(`/accounts/${encodeURIComponent(subject)}/enable`, {
        method: "POST",
      });
    },

    setPassword(subject, password) {
      return call<PasswordRotateResult>(`/accounts/${encodeURIComponent(subject)}/password`, {
        method: "POST",
        body: { password },
      });
    },

    renameAccount(subject, username) {
      return call<RenameResult>(`/accounts/${encodeURIComponent(subject)}/username`, {
        method: "POST",
        body: { username },
      });
    },

    deleteAccount(subject) {
      return call<AccountDeleteResult>(`/accounts/${encodeURIComponent(subject)}`, {
        method: "DELETE",
      });
    },

    listSessions(subject) {
      return call<SessionListResult>(`/accounts/${encodeURIComponent(subject)}/sessions`);
    },

    revokeSession(subject, familyId) {
      return call<SessionRevokeResult>(
        `/accounts/${encodeURIComponent(subject)}/sessions/${encodeURIComponent(familyId)}`,
        { method: "DELETE" },
      );
    },

    revokeAllSessions(subject) {
      return call<SessionRevokeAllResult>(`/accounts/${encodeURIComponent(subject)}/sessions/revoke`, {
        method: "POST",
      });
    },

    listAudit(query = {}) {
      return call<AuditListResult>(`/audit${queryString({ ...query })}`);
    },
  };
}

export const consoleApi: ConsoleApi = createConsoleApi();
