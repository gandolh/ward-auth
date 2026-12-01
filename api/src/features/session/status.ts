import type Database from "better-sqlite3";
import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import { z } from "zod";

import { getDb } from "../../db/connection.js";
import { findUserBySubject } from "../../db/users.js";
import { errorReply } from "../../lib/replies.js";
import { hasLiveFamily } from "../../grants/resolve.js";
import { CLIENT_ASSERTION_TYPE, verifyClientAssertion } from "../../oidc/client-auth.js";
import { wardRole } from "../../oidc/account.js";

export interface SessionStatusRoutesOptions {
  db?: Database.Database;
  issuer?: string;
}

const statusBody = z.object({
  wardSid: z.string().min(1).max(128),
  subject: z.string().min(1).max(64),
});

const credentialBody = z.object({
  client_assertion_type: z.string(),
  client_assertion: z.string(),
});

export const STATUS_ROUTE_SCHEMA = {
  200: z.object({ active: z.boolean(), role: z.string().optional() }),
  401: errorReply,
};

const INACTIVE = Object.freeze({ active: false });

export function sessionStatusFor(
  db: Database.Database,
  clientId: string,
  wardSid: string,
  subject: string,
): { active: true; role: string } | { active: false } {
  const user = findUserBySubject(db, subject);
  if (user === undefined || user.disabled_at !== null) return INACTIVE;
  if (!hasLiveFamily(db, wardSid, subject)) return INACTIVE;

  const role = wardRole(db, subject, clientId);
  if (role === undefined) return INACTIVE;
  return { active: true, role };
}

export const sessionStatusRoutes: FastifyPluginAsyncZod<SessionStatusRoutesOptions> = async (app, options) => {
  const issuer = options.issuer ?? (await import("../../config.js")).OIDC?.issuer;
  if (issuer === undefined) {
    app.log.info("WARD_OIDC_ISSUER is unset; POST /session-status is not mounted");
    return;
  }

  const database = async (): Promise<Database.Database> => options.db ?? (await getDb());

  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(null, undefined);
    }
  });

  app.post(
    "/session-status",
    { bodyLimit: 16 * 1024, schema: { response: STATUS_ROUTE_SCHEMA } },
    async (request, reply) => {
      reply.header("cache-control", "no-store");

      const credentials = credentialBody.safeParse(request.body);
      const client = await verifyClientAssertion(
        await database(),
        credentials.success && credentials.data.client_assertion_type === CLIENT_ASSERTION_TYPE
          ? credentials.data.client_assertion
          : undefined,
        { audience: issuer },
      );
      if (!client.ok) {
        request.log.warn(
          { reason: client.reason },
          "session-status: refusing a request with no usable client assertion",
        );
        return reply.code(401).send({ error: "invalid_client" });
      }

      const parsed = statusBody.safeParse(request.body);
      if (!parsed.success) {
        request.log.warn({ client: client.clientId }, "session-status: body is not { wardSid, subject }");
        return INACTIVE;
      }

      const answer = sessionStatusFor(await database(), client.clientId, parsed.data.wardSid, parsed.data.subject);
      request.log.debug({ client: client.clientId, active: answer.active }, "session-status: answered");
      return answer;
    },
  );
};
