import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import { z } from "zod";

import { recordConsoleAudit } from "../../audit.js";
import { requireConsoleSession } from "../../auth/console-guard.js";
import { errorReply } from "../../lib/replies.js";
import {
  createApp,
  deleteApp,
  getApp,
  listApps,
  renameApp,
  oidcClientOf,
  setOidcClient,
  setPublicRegistration,
  type AppRow,
} from "../../db/apps.js";
import { parseClientRegistration } from "../../oidc/clients.js";
import { listGrantsForApp } from "../../db/grants.js";
import {
  appView,
  appViewSchema,
  databaseResolver,
  isCheckViolation,
  isUniqueViolation,
  SLUG_PATTERN,
  type AdminRoutesOptions,
} from "./support.js";

const slugParams = z.object({
  slug: z.string().min(1).max(64),
});

const appName = z.string().trim().min(1).max(128);
const baselineRole = z.string().min(1).max(128);

const createAppBody = z.object({
  slug: z.string().trim().min(1).max(64).regex(SLUG_PATTERN),
  name: appName,
  publicRegistration: z.boolean().optional(),
  baselineRole: baselineRole.optional(),
});

const patchAppBody = z
  .object({
    name: appName.optional(),
    publicRegistration: z.boolean().optional(),
    baselineRole: baselineRole.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: "no fields to update" });

const oidcUri = z.string().trim().min(1).max(512);
const putOidcBody = z.object({
  redirectUris: z.array(oidcUri).max(10),
  postLogoutRedirectUris: z.array(oidcUri).max(10),
  jwks: z.unknown(),
});

interface FieldChange {
  from: unknown;
  to: unknown;
}

const appReply = z.object({ app: appViewSchema });
const listSchema = { 200: z.object({ apps: z.array(appViewSchema) }) };
const detailSchema = {
  200: z.object({ app: appViewSchema, grantCount: z.number() }),
  400: errorReply,
  404: errorReply,
};
const createSchema = { 201: appReply, 400: errorReply, 409: errorReply };
const updateSchema = { 200: appReply, 400: errorReply, 404: errorReply };
const deleteSchema = {
  200: z.object({ deleted: z.string(), grantsRevoked: z.number() }),
  400: errorReply,
  404: errorReply,
};

export const adminAppsRoutes: FastifyPluginAsyncZod<AdminRoutesOptions> = async (app, options) => {
  const database = databaseResolver(options);

  app.addHook("preValidation", requireConsoleSession);

  app.get("/console/apps", { schema: { response: listSchema } }, async (_request, reply) => {
    const db = await database();
    return reply.code(200).send({ apps: listApps(db).map(appView) });
  });

  app.get("/console/apps/:slug", { schema: { params: slugParams, response: detailSchema } }, async (request, reply) => {
    const db = await database();
    const row = getApp(db, request.params.slug);
    if (row === undefined) {
      return reply.code(404).send({ error: "app_not_found" });
    }

    return reply.code(200).send({
      app: appView(row),
      grantCount: listGrantsForApp(db, row.slug).length,
    });
  });

  app.post("/console/apps", { schema: { body: createAppBody, response: createSchema } }, async (request, reply) => {
    const { slug, name, publicRegistration = false } = request.body;
    const role = request.body.baselineRole;

    if (publicRegistration && role === undefined) {
      return reply.code(400).send({ error: "baseline_role_required" });
    }
    if (!publicRegistration && role !== undefined) {
      return reply.code(400).send({ error: "baseline_role_requires_open" });
    }

    const db = await database();

    let created: AppRow;
    try {
      created = db.transaction((): AppRow => {
        const row = createApp(db, {
          slug,
          name,
          publicRegistration,
          baselineRole: role ?? null,
        });

        recordConsoleAudit(db, request, {
          action: "app.create",
          targetKind: "app",
          targetId: row.slug,
          detail: {
            name: row.name,
            publicRegistration: row.public_registration === 1,
            baselineRole: row.baseline_role,
          },
        });

        return row;
      })();
    } catch (error) {
      if (isUniqueViolation(error)) {
        return reply.code(409).send({ error: "app_exists" });
      }
      if (isCheckViolation(error)) {
        return reply.code(400).send({ error: "invalid_request" });
      }
      throw error;
    }

    return reply.code(201).send({ app: appView(created) });
  });

  app.patch(
    "/console/apps/:slug",
    { schema: { params: slugParams, body: patchAppBody, response: updateSchema } },
    async (request, reply) => {
      const db = await database();
      const before = getApp(db, request.params.slug);
      if (before === undefined) {
        return reply.code(404).send({ error: "app_not_found" });
      }

      const touchesRegistration =
        request.body.publicRegistration !== undefined || request.body.baselineRole !== undefined;

      const open = request.body.publicRegistration ?? before.public_registration === 1;
      const role = request.body.baselineRole !== undefined ? request.body.baselineRole : before.baseline_role;

      if (open && role === null) {
        return reply.code(400).send({ error: "baseline_role_required" });
      }
      if (!open && request.body.baselineRole != null) {
        return reply.code(400).send({ error: "baseline_role_requires_open" });
      }

      let after: AppRow;
      try {
        after = db.transaction((): AppRow => {
          if (request.body.name !== undefined) {
            renameApp(db, before.slug, request.body.name);
          }
          if (touchesRegistration) {
            setPublicRegistration(db, before.slug, open, open ? role : null);
          }

          const row = getApp(db, before.slug);
          if (row === undefined) throw new Error("the app was gone during its own update");

          const renamed: Record<string, FieldChange> = {};
          if (row.name !== before.name) {
            renamed["name"] = { from: before.name, to: row.name };
          }

          const registration: Record<string, FieldChange> = {};
          if (row.public_registration !== before.public_registration) {
            registration["publicRegistration"] = {
              from: before.public_registration === 1,
              to: row.public_registration === 1,
            };
          }
          if (row.baseline_role !== before.baseline_role) {
            registration["baselineRole"] = { from: before.baseline_role, to: row.baseline_role };
          }

          if (Object.keys(renamed).length > 0) {
            recordConsoleAudit(db, request, {
              action: "app.update",
              targetKind: "app",
              targetId: row.slug,
              detail: { changed: renamed },
            });
          }
          if (Object.keys(registration).length > 0) {
            recordConsoleAudit(db, request, {
              action: "app.registration",
              targetKind: "app",
              targetId: row.slug,
              detail: { changed: registration },
            });
          }

          return row;
        })();
      } catch (error) {
        if (isCheckViolation(error)) {
          return reply.code(400).send({ error: "invalid_request" });
        }
        throw error;
      }

      return reply.code(200).send({ app: appView(after) });
    },
  );

  app.put(
    "/console/apps/:slug/oidc",
    { schema: { params: slugParams, body: putOidcBody, response: updateSchema } },
    async (request, reply) => {
      const { redirectUris, postLogoutRedirectUris, jwks } = request.body;
      const registration = await parseClientRegistration({ redirectUris, postLogoutRedirectUris, jwks });
      if (typeof registration === "string") {
        return reply.code(400).send({ error: registration });
      }

      const db = await database();
      const before = getApp(db, request.params.slug);
      if (before === undefined) {
        return reply.code(404).send({ error: "app_not_found" });
      }

      const after = db.transaction((): AppRow => {
        setOidcClient(db, before.slug, registration);
        const row = getApp(db, before.slug);
        if (row === undefined) throw new Error("the app was gone during its own OIDC update");
        const was = oidcClientOf(before);
        recordConsoleAudit(db, request, {
          action: "app.oidc_client",
          targetKind: "app",
          targetId: row.slug,
          detail: {
            redirectUris: { from: was.redirectUris, to: registration.redirectUris },
            postLogoutRedirectUris: {
              from: was.postLogoutRedirectUris,
              to: registration.postLogoutRedirectUris,
            },
            kids: {
              from: was.jwks?.keys.map((key) => key["kid"]) ?? [],
              to: registration.jwks?.keys.map((key) => key["kid"]) ?? [],
            },
          },
        });
        return row;
      })();

      return reply.code(200).send({ app: appView(after) });
    },
  );

  app.delete(
    "/console/apps/:slug",
    { schema: { params: slugParams, response: deleteSchema } },
    async (request, reply) => {
      const db = await database();
      const row = getApp(db, request.params.slug);
      if (row === undefined) {
        return reply.code(404).send({ error: "app_not_found" });
      }

      const grantsRevoked = db.transaction((): number => {
        const count = listGrantsForApp(db, row.slug).length;
        deleteApp(db, row.slug);

        recordConsoleAudit(db, request, {
          action: "app.delete",
          targetKind: "app",
          targetId: row.slug,
          detail: {
            name: row.name,
            publicRegistration: row.public_registration === 1,
            grantsRevoked: count,
          },
        });

        return count;
      })();

      return reply.code(200).send({ deleted: row.slug, grantsRevoked });
    },
  );
};
