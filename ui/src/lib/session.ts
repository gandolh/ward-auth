import { WardApiError, readSessionState, refresh, type SessionResult } from "./api.js";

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

// The tabs of a browser share one refresh cookie, so they take turns: a tab that waited finds the session renewed and
// doesn't refresh. Without Web Locks, or after five seconds of waiting, it reads out of turn. Ward forgives a token
// that was just replaced for ten seconds (REFRESH_RACE_GRACE_SECONDS), so the wait ends well inside that grace: a tab
// that reads out of turn then still shows a token Ward won't end the session for.
async function readInTurn(): Promise<Session> {
  if (!("locks" in navigator)) return read();
  let started = false;
  try {
    return await navigator.locks.request("ward-session", { signal: AbortSignal.timeout(5_000) }, () => {
      started = true;
      return read();
    });
  } catch (error) {
    if (started) throw error;
    return read();
  }
}

export function readSession(): Promise<Session> {
  inFlight ??= readInTurn().finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

// The access cookie lasts 15 minutes and the page can stay open for longer, so a refused call reads the session once
// and goes again. Ward answers `unauthorized` before it reads the body or counts an attempt.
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
