import type { FastifyInstance } from "fastify";
import { getPublicJwks } from "../../tokens/service.js";

export async function jwksRoutes(app: FastifyInstance): Promise<void> {
  const jwks = await getPublicJwks();

  const body = JSON.stringify(jwks);

  app.log.info({ kids: jwks.keys.map((key) => key.kid) }, "signing keys loaded; JWKS ready to publish");

  app.get("/.well-known/jwks.json", async (_request, reply) => {
    reply.header("cache-control", "public, max-age=300");
    // RFC 7517's registered media type. `jose`'s remote key set sends
    // `Accept: application/json, application/jwk-set+json`, and so does every
    // other JWKS client worth supporting.
    reply.type("application/jwk-set+json");
    return body;
  });
}
