import type Database from "better-sqlite3";

import { recordActorAudit, type AuditActor } from "../audit.js";
import { grantTargetId } from "../db/audit-log.js";
import {
  ensureGrant,
  listGrantsForSubject,
  revokeAppAccess as revokeAppAccessRows,
  revokeGrant,
  SUPERUSER_ACTOR,
  type GrantRow,
} from "../db/grants.js";

function grantedByFor(actor: AuditActor): string {
  return actor.actorKind === "account" && actor.actorSubject !== null
    ? (actor.actorSubject ?? SUPERUSER_ACTOR)
    : SUPERUSER_ACTOR;
}

export interface GrantTriple {
  subject: string;
  appSlug: string;
  role: string;
}

export interface AddGrantResult {
  grant: GrantRow;
  created: boolean;
}

export function addGrant(db: Database.Database, actor: AuditActor, input: GrantTriple): AddGrantResult {
  const grantedBy = grantedByFor(actor);

  return db.transaction((): AddGrantResult => {
    const inserted = ensureGrant(db, { ...input, grantedBy });

    if (inserted === undefined) {
      const existing = listGrantsForSubject(db, input.subject).find(
        (row) => row.app_slug === input.appSlug && row.role === input.role,
      );
      if (existing === undefined) {
        throw new Error("grant vanished between insert and read");
      }
      return { grant: existing, created: false };
    }

    recordActorAudit(db, actor, {
      action: "grant.create",
      targetKind: "grant",
      targetId: grantTargetId(input.subject, input.appSlug, input.role),
      detail: { subject: input.subject, appSlug: input.appSlug, role: input.role },
    });

    return { grant: inserted, created: true };
  })();
}

export interface RemoveGrantResult {
  removed: boolean;
}

export function removeGrant(db: Database.Database, actor: AuditActor, input: GrantTriple): RemoveGrantResult {
  return db.transaction((): RemoveGrantResult => {
    if (!revokeGrant(db, input.subject, input.appSlug, input.role)) {
      return { removed: false };
    }

    recordActorAudit(db, actor, {
      action: "grant.revoke",
      targetKind: "grant",
      targetId: grantTargetId(input.subject, input.appSlug, input.role),
      detail: { subject: input.subject, appSlug: input.appSlug, role: input.role },
    });

    return { removed: true };
  })();
}

export interface RemoveAppAccessResult {
  removed: number;
  roles: string[];
}

export function removeAppAccess(
  db: Database.Database,
  actor: AuditActor,
  input: { subject: string; appSlug: string },
): RemoveAppAccessResult {
  return db.transaction((): RemoveAppAccessResult => {
    const roles = listGrantsForSubject(db, input.subject)
      .filter((row) => row.app_slug === input.appSlug)
      .map((row) => row.role);

    const removed = revokeAppAccessRows(db, input.subject, input.appSlug);
    if (removed === 0) {
      return { removed: 0, roles: [] };
    }

    recordActorAudit(db, actor, {
      action: "grant.revoke_app",
      targetKind: "app",
      targetId: input.appSlug,
      detail: { subject: input.subject, appSlug: input.appSlug, roles },
    });

    return { removed, roles };
  })();
}
