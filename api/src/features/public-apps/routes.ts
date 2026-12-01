import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import { z } from "zod";

import { listOpenApps } from "../../db/apps.js";
import { getDb } from "../../db/connection.js";

export interface PublicAppsRoutesOptions {
  db?: Database.Database;
}

export const PUBLIC_APPS_RESPONSE_SCHEMA = {
  200: z.array(z.object({ slug: z.string(), name: z.string() })),
};

export const publicAppsRoutes: FastifyPluginAsyncZod<PublicAppsRoutesOptions> = async (app, options) => {
  const database = async (): Promise<Database.Database> => options.db ?? (await getDb());

  app.get("/apps", { schema: { response: PUBLIC_APPS_RESPONSE_SCHEMA } }, async (_request, reply) => {
    reply.header("cache-control", "no-store");

    const db = await database();
    return reply.code(200).send(listOpenApps(db).map((row) => ({ slug: row.slug, name: row.name })));
  });
};
