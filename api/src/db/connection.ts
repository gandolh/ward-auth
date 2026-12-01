import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";

export function openDatabase(dbPath: string): Database.Database {
  mkdirSync(dirname(dbPath), { recursive: true });

  const connection = new Database(dbPath);

  connection.pragma("journal_mode = WAL");

  connection.pragma("foreign_keys = ON");

  return connection;
}

let singleton: Database.Database | undefined;

export async function getDb(): Promise<Database.Database> {
  if (!singleton) {
    const { WARD_DB_PATH } = await import("../config.js");
    singleton = openDatabase(WARD_DB_PATH);
  }
  return singleton;
}

export function closeDb(): void {
  if (singleton?.open) {
    singleton.close();
  }
  singleton = undefined;
}
