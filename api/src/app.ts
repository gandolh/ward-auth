import { serializerCompiler, validatorCompiler } from "@fastify/type-provider-zod";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { errorsPlugin } from "./plugins/errors.js";
import { expirySweepPlugin } from "./plugins/expiry-sweep.js";
import { accountRoutes } from "./features/account/index.js";
import {
  adminAccountsRoutes,
  adminAppsRoutes,
  adminAuditRoutes,
  adminGrantsRoutes,
  adminSessionsRoutes,
} from "./features/admin/index.js";
import { authRoutes } from "./features/auth/index.js";
import { consoleRoutes } from "./features/console/index.js";
import { healthRoutes } from "./features/health/index.js";
import { jwksRoutes } from "./features/jwks/index.js";
import { notifyRoutes } from "./features/notify/index.js";
import { publicAppsRoutes } from "./features/public-apps/index.js";
import { registerRoutes } from "./features/register/index.js";
import { sessionRoutes, sessionStatusRoutes } from "./features/session/index.js";
import { oidcRoutes } from "./oidc/routes.js";

export interface BuildAppOptions {
  server?: Pick<FastifyServerOptions, "keepAliveTimeout">;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    ...options.server,
    logger: true,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(errorsPlugin);
  await app.register(expirySweepPlugin);

  await app.register(healthRoutes);
  await app.register(jwksRoutes);
  await app.register(authRoutes);
  await app.register(consoleRoutes);

  await app.register(sessionRoutes);

  await app.register(notifyRoutes);

  await app.register(adminAppsRoutes);
  await app.register(adminGrantsRoutes);
  await app.register(adminAccountsRoutes);
  await app.register(adminSessionsRoutes);
  await app.register(adminAuditRoutes);

  await app.register(accountRoutes);

  await app.register(publicAppsRoutes);

  await app.register(registerRoutes);

  await app.register(oidcRoutes);

  await app.register(sessionStatusRoutes);

  return app;
}
