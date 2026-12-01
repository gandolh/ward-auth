import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import { z } from "zod";

import { liveAccessSession } from "../../auth/access-session.js";
import { getDb } from "../../db/connection.js";
import { INACTIVE, type SessionResolution } from "../../grants/resolve.js";

export const SESSION_RESPONSE_SCHEMA = {
  200: z.object({
    active: z.boolean(),
    subject: z.string().optional(),
    username: z.string().optional(),
    grants: z.record(z.string(), z.array(z.string())).optional(),
  }),
};

export interface SessionRoutesOptions {
  db?: Database.Database;
}

export const sessionRoutes: FastifyPluginAsyncZod<SessionRoutesOptions> = async (app, options) => {
  const database = async (): Promise<Database.Database> => options.db ?? (await getDb());

  app.get(
    "/session",
    { schema: { response: SESSION_RESPONSE_SCHEMA } },
    async (request, reply): Promise<SessionResolution> => {
      reply.header("cache-control", "no-store");

      const live = await liveAccessSession(await database(), request.headers.cookie, request.log);
      return live?.resolution ?? INACTIVE;
    },
  );
};
