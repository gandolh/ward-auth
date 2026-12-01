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

export function readSession(): Promise<Session> {
  inFlight ??= read().finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}
