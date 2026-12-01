import type { FastifyRequest } from "fastify";

export function sameOrigin(request: FastifyRequest, publicOrigin: string): boolean {
  if (!fetchedFromSameOrigin(request)) return false;
  const origin = presentedOrigin(request);
  return origin === undefined || originIs(origin, publicOrigin);
}

export async function sameOriginAsWard(request: FastifyRequest): Promise<boolean> {
  if (!fetchedFromSameOrigin(request)) return false;
  const origin = presentedOrigin(request);
  return origin === undefined || originIs(origin, await wardPublicOrigin());
}

function fetchedFromSameOrigin(request: FastifyRequest): boolean {
  const fetchSite = request.headers["sec-fetch-site"];
  return typeof fetchSite !== "string" || fetchSite.length === 0 || fetchSite === "same-origin";
}

function presentedOrigin(request: FastifyRequest): string | undefined {
  const origin = request.headers.origin;
  return origin !== undefined && origin.length > 0 ? origin : undefined;
}

function originIs(origin: string, publicOrigin: string): boolean {
  try {
    return new URL(origin).origin === publicOrigin;
  } catch {
    return false;
  }
}

let publicOriginPromise: Promise<string> | undefined;

async function wardPublicOrigin(): Promise<string> {
  publicOriginPromise ??= (async () => {
    const { WARD_PUBLIC_ORIGIN } = await import("../config.js");
    return WARD_PUBLIC_ORIGIN;
  })();
  return publicOriginPromise;
}
