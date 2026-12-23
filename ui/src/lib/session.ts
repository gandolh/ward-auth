import {
  WardApiError,
  changeOwnPassword,
  login,
  logout,
  readSessionState,
  refresh,
  type ChangePasswordResult,
  type LoginResult,
  type SessionResult,
} from "./api.js";

export type Session =
  | { readonly status: "loading" }
  | {
      readonly status: "signed-in";
      readonly subject: string;
      readonly username: string;
      readonly grants: Record<string, string[]>;
    }
  | { readonly status: "signed-out" }
  | { readonly status: "unreachable" };

let inFlight: Promise<Session> | undefined;

function fromSessionResult(result: SessionResult): Session | undefined {
  if (!result.active) return undefined;
  if (result.subject === undefined || result.username === undefined) return undefined;
  return {
    status: "signed-in",
    subject: result.subject,
    username: result.username,
    grants: result.grants ?? {},
  };
}

async function read(): Promise<Session> {
  let first: SessionResult;
  try {
    first = await readSessionState();
  } catch {
    return { status: "unreachable" };
  }

  const live = fromSessionResult(first);
  if (live !== undefined) return live;

  try {
    await refresh();
  } catch {
    try {
      await readSessionState();
    } catch {
      return { status: "unreachable" };
    }
    return { status: "signed-out" };
  }

  try {
    const second = await readSessionState();
    return fromSessionResult(second) ?? { status: "signed-out" };
  } catch {
    return { status: "unreachable" };
  }
}

// A tab that gave up waiting for its turn may be holding the token another tab is about to replace, so it asks only.
async function look(): Promise<Session> {
  try {
    return fromSessionResult(await readSessionState()) ?? { status: "unreachable" };
  } catch {
    return { status: "unreachable" };
  }
}

// The tabs of a browser share one refresh cookie. The requests that write it (a sign-in, a sign-out, a password change
// and the refresh below) take turns, so each leaves with the cookie the one before it left behind. The wait has no limit
// of its own: api.ts limits every request, from the moment it is sent. Without Web Locks, or when the browser refuses the
// lock (one that blocks site storage does), a request leaves out of turn. A browser can also take the lock away from a
// page it suspends, so the answer is the request's own and never the lock's.
async function inTurn<T>(send: () => Promise<T>, wait?: AbortSignal): Promise<T> {
  if (!("locks" in navigator)) return send();
  let sent: Promise<T> | undefined;
  try {
    await navigator.locks.request("ward-session", { signal: wait }, () => (sent = send()));
  } catch (error) {
    if (sent === undefined && wait?.aborted === true) throw error;
  }
  return sent ?? send();
}

// A tab that waited finds the session renewed and doesn't refresh. After five seconds of waiting it only asks GET
// /session: it shows the account when the session is active, and says Ward is unreachable when it isn't.
function readInTurn(): Promise<Session> {
  return inTurn(read, AbortSignal.timeout(5_000)).catch(look);
}

export function readSession(): Promise<Session> {
  inFlight ??= readInTurn().finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

// The access cookie lasts 15 minutes and the page can stay open for longer, so a refused call reads the session once
// and goes again. Nothing is written when Ward answers `unauthorized`, so the same call may leave twice.
export async function withSession<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (!(error instanceof WardApiError) || error.code !== "unauthorized") throw error;
    const session = await readSession();
    if (session.status === "signed-in") return send();
    if (session.status === "unreachable") throw new WardApiError("unreachable", 0);
    throw error;
  }
}

export function signIn(username: string, password: string): Promise<LoginResult> {
  return inTurn(() => login(username, password));
}

export function signOut(): Promise<void> {
  return inTurn(logout);
}

// The turn is inside withSession: a renewal in between asks for the same lock, which a page can't hold twice.
export function changePassword(current: string, next: string): Promise<ChangePasswordResult> {
  return withSession(() => inTurn(() => changeOwnPassword(current, next)));
}
