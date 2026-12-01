import closeWithGrace from "close-with-grace";

import { HOST, PORT } from "./config.js";
import { getDb, closeDb } from "./db/connection.js";
import { runMigrations } from "./db/migrate.js";
import { buildApp } from "./app.js";

const db = await getDb();
runMigrations(db);

const app = await buildApp({ server: { keepAliveTimeout: 125_000 } });

closeWithGrace({ delay: 8_000 }, async ({ signal, err }) => {
  if (err !== undefined) app.log.error({ err }, "shutting down after an error");
  else app.log.info({ signal }, "shutting down");
  try {
    await app.close();
  } finally {
    closeDb();
  }
});

await app.listen({ host: HOST, port: PORT });
