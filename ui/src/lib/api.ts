const JSON_HEADERS: Readonly<Record<string, string>> = { accept: "application/json" };

export const WARD_API = "/ward-api";

export type WardErrorCode =
  | "invalid_request"
  | "invalid_credentials"
  | "account_disabled"
  | "too_many_attempts"
  | "invalid_refresh"
  | "cross_site"
  | "registration_closed"
  | "username_taken"
  | "password_too_short"
  | "password_too_long"
  | "expired_token"
  | "invalid_token"
  | "unauthorized"
  | "unreachable"
  | "unexpected";

export class WardApiError extends Error {
  readonly code: WardErrorCode;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(code: WardErrorCode, status: number, retryAfterSeconds?: number) {
    super(`ward: ${code} (${String(status)})`);
    this.name = "WardApiError";
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const ERROR_CODES: ReadonlySet<string> = new Set<WardErrorCode>([
  "invalid_request",
  "invalid_credentials",
  "account_disabled",
  "too_many_attempts",
  "invalid_refresh",
  "cross_site",
  "registration_closed",
  "username_taken",
  "password_too_short",
  "password_too_long",
  "expired_token",
  "invalid_token",
  "unauthorized",
]);

export function errorCodeFrom(body: unknown): WardErrorCode {
  if (typeof body !== "object" || body === null) return "unexpected";
  if (!Object.hasOwn(body, "error")) return "unexpected";
  const code: unknown = (body as { error?: unknown }).error;
  if (typeof code !== "string" || !ERROR_CODES.has(code)) return "unexpected";
  return code as WardErrorCode;
}

export function retryAfterFrom(body: unknown): number {
  const raw: unknown =
    typeof body === "object" && body !== null && Object.hasOwn(body, "retryAfterSeconds")
      ? (body as { retryAfterSeconds?: unknown }).retryAfterSeconds
      : undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 1;
  return Math.min(Math.ceil(raw), 3600);
}

async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined;
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export const ANSWER_TIMEOUT_MS = 10_000;
// A refresh that is cut off after Ward spent the token leaves the browser holding the spent one, and showing that
// later ends the session. So it waits much longer than the others.
const REFRESH_TIMEOUT_MS = 60_000;

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const signal = init.signal ?? AbortSignal.timeout(ANSWER_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${WARD_API}${path}`, {
      credentials: "same-origin",
      ...init,
      signal,
      headers: { ...JSON_HEADERS, ...init.headers },
    });
  } catch {
    throw new WardApiError("unreachable", 0);
  }

  const body = await parseBody(response);
  // the limit can also run out between the headers and the body
  if (signal.aborted) throw new WardApiError("unreachable", 0);
  if (!response.ok) {
    const code = errorCodeFrom(body);
    throw new WardApiError(code, response.status, code === "too_many_attempts" ? retryAfterFrom(body) : undefined);
  }
  return body as T;
}

function postJson<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return request<T>(path, {
    method: "POST",
    signal,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export interface LoginResult {
  subject: string;
  username: string;
  emailVerified: boolean;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
}

// Under /refresh, where the browser shows the refresh cookie: Ward ends that session when it opens the new one.
export function login(username: string, password: string): Promise<LoginResult> {
  return postJson<LoginResult>("/refresh/login", { username, password });
}

export interface RefreshResult {
  subject: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
}

export function refresh(): Promise<RefreshResult> {
  return postJson<RefreshResult>("/refresh", undefined, AbortSignal.timeout(REFRESH_TIMEOUT_MS));
}

export const LOGOUT_PATH = "/refresh/logout";

export async function logout(): Promise<void> {
  await postJson<undefined>(LOGOUT_PATH);
}

export interface SessionResult {
  active: boolean;
  subject?: string;
  username?: string;
  grants?: Record<string, string[]>;
}

export function readSessionState(): Promise<SessionResult> {
  return request<SessionResult>("/session", { method: "GET" });
}

export interface RegisterInput {
  app: string;
  username: string;
  email: string;
  password: string;
}

export interface RegisterResult {
  subject: string;
  username: string;
  email: string;
  emailVerified: boolean;
  app: string;
  role: string;
  verificationSent: boolean;
  verificationExpiresAt: string;
}

export function register(input: RegisterInput): Promise<RegisterResult> {
  return postJson<RegisterResult>("/register", input);
}

export interface AccountResult {
  subject: string;
  username: string;
  email: string | null;
  emailVerified: boolean;
  createdAt: string;
}

export function getAccount(): Promise<AccountResult> {
  return request<AccountResult>("/account", { method: "GET" });
}

export interface ChangePasswordResult {
  subject: string;
  sessionsRevoked: number;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
}

export function changeOwnPassword(currentPassword: string, newPassword: string): Promise<ChangePasswordResult> {
  return postJson<ChangePasswordResult>("/account/password", { currentPassword, newPassword });
}

export interface RevokeOthersResult {
  revoked: number;
  tokensRevoked: number;
  spared: string;
}

export function revokeOtherSessions(): Promise<RevokeOthersResult> {
  return postJson<RevokeOthersResult>("/account/sessions/revoke-others");
}

export interface OpenAppView {
  slug: string;
  name: string;
}

export function listOpenApps(): Promise<OpenAppView[]> {
  return request<OpenAppView[]>("/apps", { method: "GET" });
}

export async function verifyEmail(token: string): Promise<void> {
  await request<{ verified: true }>(`/verify?token=${encodeURIComponent(token)}`, {
    method: "GET",
  });
}
