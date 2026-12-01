import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import { z } from "zod";

import { consoleActor } from "../../audit.js";
import { requireConsoleSession } from "../../auth/console-guard.js";
import { errorReply } from "../../lib/replies.js";
import { getApp } from "../../db/apps.js";
import { listGrantsForApp, listGrantsForSubject } from "../../db/grants.js";
import { findUserBySubject } from "../../db/users.js";
import { addGrant, removeAppAccess, removeGrant } from "../../grants/write.js";
import {
  databaseResolver,
  grantView,
  grantViewSchema,
  isForeignKeyViolation,
  type AdminRoutesOptions,
} from "./support.js";

const subject = z.string().min(1).max(64);
const appSlug = z.string().min(1).max(64);
const role = z.string().min(1).max(128);

const grantBody = z.object({ subject, appSlug, role });

const revokeBody = z.object({ subject, appSlug, role: role.optional() });

const listQuery = z
  .object({ subject: subject.optional(), app: appSlug.optional() })
  .refine((q) => (q.subject === undefined) !== (q.app === undefined), {
    message: "exactly one of subject or app",
  });

const listSchema = { 200: z.object({ grants: z.array(grantViewSchema) }), 400: errorReply, 404: errorReply };
const grantSchema = {
  200: z.object({ grant: grantViewSchema, created: z.boolean() }),
  400: errorReply,
  404: errorReply,
};
const revokeSchema = { 200: z.object({ removed: z.number(), roles: z.array(z.string()) }), 400: errorReply };

export const adminGrantsRoutes: FastifyPluginAsyncZod<AdminRoutesOptions> = async (app, options) => {
  const database = databaseResolver(options);

  app.addHook("preValidation", requireConsoleSession);

  app.get("/console/grants", { schema: { querystring: listQuery, response: listSchema } }, async (request, reply) => {
    const db = await database();

    if (request.query.subject !== undefined) {
      if (findUserBySubject(db, request.query.subject) === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }
      return reply.code(200).send({ grants: listGrantsForSubject(db, request.query.subject).map(grantView) });
    }

    const slug = request.query.app;
    if (slug === undefined) throw new Error("neither subject nor app passed the refinement");
    if (getApp(db, slug) === undefined) {
      return reply.code(404).send({ error: "app_not_found" });
    }
    return reply.code(200).send({ grants: listGrantsForApp(db, slug).map(grantView) });
  });

  app.post("/console/grants", { schema: { body: grantBody, response: grantSchema } }, async (request, reply) => {
    const db = await database();
    const account = findUserBySubject(db, request.body.subject);
    if (account === undefined) {
      return reply.code(404).send({ error: "account_not_found" });
    }
    if (getApp(db, request.body.appSlug) === undefined) {
      return reply.code(404).send({ error: "app_not_found" });
    }

    try {
      const result = addGrant(db, consoleActor(request), request.body);
      return reply.code(200).send({ grant: grantView(result.grant), created: result.created });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        return reply.code(404).send({ error: "grant_target_missing" });
      }
      throw error;
    }
  });

  app.delete("/console/grants", { schema: { body: revokeBody, response: revokeSchema } }, async (request, reply) => {
    const db = await database();
    const actor = consoleActor(request);

    if (request.body.role === undefined) {
      const result = removeAppAccess(db, actor, {
        subject: request.body.subject,
        appSlug: request.body.appSlug,
      });
      return reply.code(200).send({ removed: result.removed, roles: result.roles });
    }

    const target = { ...request.body, role: request.body.role };
    const result = removeGrant(db, actor, target);
    return reply.code(200).send({ removed: result.removed ? 1 : 0, roles: result.removed ? [target.role] : [] });
  });
};
