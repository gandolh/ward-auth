import type Database from "better-sqlite3";
import type { FastifyInstance, FastifyReply, FastifyRequest, HTTPMethods } from "fastify";
import type Provider from "oidc-provider";

import { getDb } from "../db/connection.js";
import { getKeySet } from "../tokens/service.js";
import { sweepExpiredOidcRows } from "./adapter.js";
import { interactionRoutes } from "./interaction.js";
import { OIDC_INTERNAL_PREFIX, oidcLayout, type OidcLayout } from "./layout.js";
import { createWardProvider } from "./provider.js";

export interface OidcRoutesOptions {
  db?: Database.Database;
}

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;

const METHODS: HTTPMethods[] = ["GET", "POST", "OPTIONS"];

export interface OidcBundle {
  db: Database.Database;
  provider: Provider;
  layout: OidcLayout;
  handle: (req: FastifyRequest["raw"], res: FastifyReply["raw"]) => Promise<void>;
}

export async function oidcRoutes(app: FastifyInstance, options: OidcRoutesOptions = {}): Promise<void> {
  const { OIDC } = await import("../config.js");
  if (OIDC === undefined) {
    app.log.info("WARD_OIDC_ISSUER is unset; the OpenID Connect provider is not mounted");
    return;
  }
  const layout = oidcLayout(OIDC.issuer, OIDC.uiUrl);

  let built: Promise<OidcBundle> | undefined;
  let sweeper: NodeJS.Timeout | undefined;

  const bundle = (): Promise<OidcBundle> => {
    built ??= (async () => {
      const db = options.db ?? (await getDb());
      const provider = createWardProvider({ db, layout, keySet: await getKeySet(), log: app.log });
      const callback = provider.callback();

      sweep(db, app);
      sweeper = setInterval(() => sweep(db, app), SWEEP_INTERVAL_MS);
      sweeper.unref();

      return {
        db,
        provider,
        layout,
        handle: async (req, res) => {
          await callback(req, res);
        },
      };
    })();
    return built;
  };

  app.addHook("onClose", async () => {
    if (sweeper !== undefined) clearInterval(sweeper);
  });

  app.log.info(
    { issuer: layout.issuer, mount: OIDC_INTERNAL_PREFIX, strippedPrefix: layout.strippedPrefix },
    "OpenID Connect provider mounted",
  );

  await app.register(
    async (scope: FastifyInstance): Promise<void> => {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser("*", (_request, _payload, done) => {
        done(null, undefined);
      });

      const handler = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
        const { handle } = await bundle();
        rewriteForProvider(request.raw, layout);
        reply.hijack();
        await handle(request.raw, reply.raw);
      };

      scope.route({ method: METHODS, url: OIDC_INTERNAL_PREFIX, handler });
      scope.route({ method: METHODS, url: `${OIDC_INTERNAL_PREFIX}/*`, handler });
    },
    { logSerializers: oidcLogSerializers },
  );

  await app.register(
    async (scope: FastifyInstance): Promise<void> => {
      await interactionRoutes(scope, { resolve: bundle, layout });
    },
    { logSerializers: oidcLogSerializers },
  );
}

export function rewriteForProvider(raw: FastifyRequest["raw"] & { originalUrl?: string }, layout: OidcLayout): void {
  const internal = raw.url ?? "/";
  let rest = internal.slice(OIDC_INTERNAL_PREFIX.length);
  if (!rest.startsWith("/")) rest = `/${rest}`;
  raw.url = rest;
  raw.originalUrl = `${layout.issuerPath}${rest}`;
  raw.headers["x-forwarded-host"] = layout.host;
  raw.headers["x-forwarded-proto"] = layout.protocol;
}

function sweep(db: Database.Database, app: FastifyInstance): void {
  try {
    const removed = sweepExpiredOidcRows(db);
    if (removed.payloads + removed.authorizations > 0) {
      app.log.info(removed, "oidc: swept expired rows");
    }
  } catch (err) {
    app.log.warn({ err }, "oidc: expiry sweep failed");
  }
}

const oidcLogSerializers: Record<string, (value: unknown) => string> = {
  req: ((request: FastifyRequest): unknown => {
    const mark = request.url.indexOf("?");
    return {
      method: request.method,
      url: mark === -1 ? request.url : `${request.url.slice(0, mark)}?<redacted>`,
      host: request.host,
      remoteAddress: request.ip,
      remotePort: request.socket.remotePort,
    };
  }) as unknown as (value: unknown) => string,
};
