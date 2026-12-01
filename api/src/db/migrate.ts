import type Database from "better-sqlite3";
import { MIGRATIONS, type Migration } from "./migrations/index.js";

const APPLIED_TABLE_DDL = `
  CREATE TABLE IF NOT EXISTS ward_migrations (
    name       TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )
`;

export function runMigrations(db: Database.Database): void {
  db.exec(APPLIED_TABLE_DDL);

  assertNamesAreUnique(MIGRATIONS);

  const applied = new Set(db.prepare("SELECT name FROM ward_migrations").pluck().all() as string[]);

  assertNoAppliedNameIsMissing(applied, MIGRATIONS);

  const record = db.prepare("INSERT INTO ward_migrations (name, applied_at) VALUES (?, ?)");

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.name)) continue;

    const apply = db.transaction(() => {
      migration.up(db);
      record.run(migration.name, new Date().toISOString());
    });
    apply();
  }
}

function assertNamesAreUnique(migrations: Migration[]): void {
  const seen = new Set<string>();
  for (const { name } of migrations) {
    if (seen.has(name)) {
      throw new Error(
        `Duplicate migration name "${name}" in MIGRATIONS. Names are the ` +
          `identity recorded in ward_migrations and must be unique.`,
      );
    }
    seen.add(name);
  }
}

function assertNoAppliedNameIsMissing(applied: Set<string>, migrations: Migration[]): void {
  const known = new Set(migrations.map((migration) => migration.name));
  for (const name of applied) {
    if (!known.has(name)) {
      throw new Error(
        `Migration "${name}" is recorded in ward_migrations but no longer appears in ` +
          `MIGRATIONS. It was renamed, reordered, or deleted — the name recorded in ` +
          `ward_migrations is the identity and must never change once a migration has run.`,
      );
    }
  }
}
