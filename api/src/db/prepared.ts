import type Database from "better-sqlite3";

export function prepareOnce<T>(build: (db: Database.Database) => T): (db: Database.Database) => T {
  const cache = new WeakMap<Database.Database, T>();

  return (db) => {
    let statements = cache.get(db);
    if (statements === undefined) {
      statements = build(db);
      cache.set(db, statements);
    }
    return statements;
  };
}

export function requireRow<T>(row: T | undefined): T {
  if (row === undefined) throw new Error("a statement that always returns a row returned none");
  return row;
}
