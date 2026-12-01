import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type { Adapter, AdapterPayload } from "oidc-provider";

import { getApp } from "../db/apps.js";
import { prepareOnce } from "../db/prepared.js";
import { clientMetadataFor } from "./clients.js";

const GRANTABLE = [
  "AccessToken",
  "AuthorizationCode",
  "RefreshToken",
  "DeviceCode",
  "BackchannelAuthenticationRequest",
  "PreAuthorizedCode",
] as const;

interface StoredRow {
  payload: string;
  consumed_at: number | null;
}

const stmts = prepareOnce((db: Database.Database) => ({
  upsert: db.prepare<[string, string, string, string | null, string | null, string | null, number | null]>(
    `INSERT INTO oidc_payloads (model, id, payload, grant_id, uid, user_code, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (model, id) DO UPDATE SET
       payload = excluded.payload,
       grant_id = excluded.grant_id,
       uid = excluded.uid,
       user_code = excluded.user_code,
       expires_at = excluded.expires_at,
       consumed_at = NULL`,
  ),

  byId: db.prepare<[string, string, number], StoredRow>(
    `SELECT payload, consumed_at FROM oidc_payloads
      WHERE model = ? AND id = ? AND (expires_at IS NULL OR expires_at > ?)`,
  ),

  byUid: db.prepare<[string, string, number], StoredRow>(
    `SELECT payload, consumed_at FROM oidc_payloads
      WHERE model = ? AND uid = ? AND (expires_at IS NULL OR expires_at > ?)`,
  ),

  byUserCode: db.prepare<[string, string, number], StoredRow>(
    `SELECT payload, consumed_at FROM oidc_payloads
      WHERE model = ? AND user_code = ? AND (expires_at IS NULL OR expires_at > ?)`,
  ),

  consume: db.prepare<[number, string, string]>(`UPDATE oidc_payloads SET consumed_at = ? WHERE model = ? AND id = ?`),

  destroy: db.prepare<[string, string]>(`DELETE FROM oidc_payloads WHERE model = ? AND id = ?`),

  revokeByGrant: db.prepare<[string]>(
    `DELETE FROM oidc_payloads
      WHERE grant_id = ? AND model IN (${GRANTABLE.map((model) => `'${model}'`).join(", ")})`,
  ),

  claimReplay: db.prepare<[string, string, number, number]>(
    `INSERT INTO oidc_payloads (model, id, payload, expires_at)
     VALUES ('ReplayDetection', ?, ?, ?)
     ON CONFLICT (model, id) DO UPDATE SET
       payload = excluded.payload, expires_at = excluded.expires_at, consumed_at = NULL
     WHERE oidc_payloads.expires_at IS NOT NULL AND oidc_payloads.expires_at <= ?`,
  ),

  sweepPayloads: db.prepare<[number]>(`DELETE FROM oidc_payloads WHERE expires_at <= ?`),
  sweepAuthorizations: db.prepare<[number]>(`DELETE FROM oidc_authorizations WHERE expires_at <= ?`),
}));

export function epochNow(): number {
  return Math.floor(Date.now() / 1000);
}

function decode(row: StoredRow | undefined): AdapterPayload | undefined {
  if (row === undefined) return undefined;
  const payload = JSON.parse(row.payload) as AdapterPayload;
  return row.consumed_at === null ? payload : { ...payload, consumed: row.consumed_at };
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export class SqliteAdapter implements Adapter {
  private readonly db: Database.Database;
  private readonly model: string;

  constructor(db: Database.Database, model: string) {
    this.db = db;
    this.model = model;
  }

  async upsert(id: string, payload: AdapterPayload, expiresIn?: number): Promise<void> {
    this.refuseClientWrites();
    stmts(this.db).upsert.run(
      this.model,
      id,
      JSON.stringify(payload),
      optionalString(payload.grantId),
      optionalString(payload.uid),
      optionalString(payload.userCode),
      typeof expiresIn === "number" ? epochNow() + expiresIn : null,
    );
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    if (this.model === "Client") return this.findClient(id);
    return decode(stmts(this.db).byId.get(this.model, id, epochNow()));
  }

  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    return decode(stmts(this.db).byUid.get(this.model, uid, epochNow()));
  }

  async findByUserCode(userCode: string): Promise<AdapterPayload | undefined> {
    return decode(stmts(this.db).byUserCode.get(this.model, userCode, epochNow()));
  }

  async consume(id: string): Promise<void> {
    stmts(this.db).consume.run(epochNow(), this.model, id);
  }

  async destroy(id: string): Promise<void> {
    this.refuseClientWrites();
    stmts(this.db).destroy.run(this.model, id);
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    stmts(this.db).revokeByGrant.run(grantId);
  }

  private findClient(id: string): AdapterPayload | undefined {
    const row = getApp(this.db, id);
    if (row === undefined) return undefined;
    return clientMetadataFor(row);
  }

  private refuseClientWrites(): void {
    if (this.model === "Client") {
      throw new Error("OIDC clients are apps; they are written through the console, not the adapter");
    }
  }
}

export function sqliteAdapterFactory(db: Database.Database): (model: string) => Adapter {
  return (model) => new SqliteAdapter(db, model);
}

export function claimReplayMarker(
  db: Database.Database,
  iss: string,
  jti: string,
  expiresAt: number,
  now: number = epochNow(),
): boolean {
  const id = createHash("sha256").update(`${iss}${jti}`).digest("base64url");
  const payload = JSON.stringify({
    iat: now,
    exp: expiresAt,
    jti: id,
    kind: "ReplayDetection",
    iss,
  });
  return stmts(db).claimReplay.run(id, payload, expiresAt, now).changes === 1;
}

export function sweepExpiredOidcRows(
  db: Database.Database,
  now: number = epochNow(),
): { payloads: number; authorizations: number } {
  return db.transaction(() => ({
    payloads: stmts(db).sweepPayloads.run(now).changes,
    authorizations: stmts(db).sweepAuthorizations.run(now).changes,
  }))();
}
