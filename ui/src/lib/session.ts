import { readSessionState, refresh, type SessionResult } from "./api.js";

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
// doesn't refresh. Without Web Locks, or after ten seconds of waiting, it reads out of turn.
async function readInTurn(): Promise<Session> {
  if (!("locks" in navigator)) return read();
  let started = false;
  try {
    return await navigator.locks.request("ward-session", { signal: AbortSignal.timeout(10_000) }, () => {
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
