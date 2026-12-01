import type { FastifyReply, FastifyRequest } from "fastify";
import { sameOriginAsWard } from "./same-origin.js";
import { readConsoleCookie, resolveConsoleSession, type ConsoleSession } from "./superuser.js";

const attached = new WeakMap<FastifyRequest, ConsoleSession>();

export function getConsoleSession(request: FastifyRequest): ConsoleSession | undefined {
  return attached.get(request);
}

const READS = new Set(["GET", "HEAD"]);

export async function requireConsoleSession(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | undefined> {
  reply.header("cache-control", "no-store");

  if (!READS.has(request.method) && !(await sameOriginAsWard(request))) {
    return reply.code(403).send({ error: "cross_site" });
  }

  const token = readConsoleCookie(request.headers.cookie);
  const session = token === undefined ? undefined : resolveConsoleSession(token);

  if (session === undefined) {
    return reply.code(401).send({ error: "unauthorized" });
  }

  attached.set(request, session);
  return undefined;
}
