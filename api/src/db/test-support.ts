import type Database from "better-sqlite3";
import { openDatabase } from "./connection.js";
import { runMigrations } from "./migrate.js";
import { createApp } from "./apps.js";
import { createUser, type UserRow } from "./users.js";

export function freshDb(): Database.Database {
  const db = openDatabase(":memory:");
  runMigrations(db);
  return db;
}

export function seedApps(db: Database.Database): void {
  createApp(db, { slug: "atrium", name: "Atrium" });
  createApp(db, { slug: "imbatranimos", name: "ImbatranimOS" });
  createApp(db, { slug: "newspapper", name: "Newspapper" });
  createApp(db, {
    slug: "prm",
    name: "Public Resource Map",
    publicRegistration: true,
    baselineRole: "user",
  });
  createApp(db, { slug: "sports-app", name: "Sports App" });
}

export function seedUser(db: Database.Database, username: string, email?: string): UserRow {
  return createUser(db, {
    username,
    passwordHash: `scrypt$not-a-real-hash$${username}`,
    email: email ?? null,
  });
}
