import { useEffect, useState } from "react";

import { WARD_API } from "./api.js";

const UID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function oidcInteraction(raw: string | null | undefined): string | undefined {
  return typeof raw === "string" && UID_PATTERN.test(raw) ? raw : undefined;
}

export function interactionResumeUrl(uid: string): string {
  return `${WARD_API}/refresh/oidc/${uid}`;
}

export function interactionContinueUrl(uid: string): string {
  return `${WARD_API}/refresh/oidc/${uid}/continue`;
}

export function interactionAbortUrl(uid: string): string {
  return `${WARD_API}/refresh/oidc/${uid}/abort`;
}

export interface InteractionClient {
  clientId: string;
  name: string;
  account: string | null;
}

export function useInteractionClient(uid: string | undefined): InteractionClient | null | undefined {
  const [client, setClient] = useState<InteractionClient | null | undefined>();

  useEffect(() => {
    if (uid === undefined) return;
    let live = true;
    void fetch(`${interactionResumeUrl(uid)}/client`, {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    })
      .then(async (response) => (response.ok ? parseClient(await response.json()) : undefined))
      .catch(() => undefined)
      .then((found) => {
        if (live) setClient(found ?? null);
      });
    return () => {
      live = false;
    };
  }, [uid]);

  return client;
}

export function parseClient(body: unknown): InteractionClient | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { clientId, name, account } = body as { clientId?: unknown; name?: unknown; account?: unknown };
  if (typeof clientId !== "string" || typeof name !== "string" || name === "") return undefined;
  return { clientId, name, account: typeof account === "string" && account !== "" ? account : null };
}
