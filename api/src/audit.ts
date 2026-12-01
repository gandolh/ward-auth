import type Database from "better-sqlite3";
import type { FastifyRequest } from "fastify";

import { getConsoleSession } from "./auth/console-guard.js";
import {
  recordAudit,
  SUPERUSER_LABEL,
  type ActorKind,
  type AuditEvent,
  type AuditLogRow,
  type TargetKind,
} from "./db/audit-log.js";

export interface AuditActor {
  actorKind: ActorKind;
  actorSubject?: string | null;
  actorLabel: string;
  detail?: Record<string, unknown>;
}

export interface ActorAuditEvent {
  action: string;
  targetKind?: TargetKind;
  targetId?: string;
  detail?: Record<string, unknown>;
}

export function consoleActor(request: FastifyRequest): AuditActor {
  const session = getConsoleSession(request);

  return {
    actorKind: "superuser",
    actorLabel: SUPERUSER_LABEL,
    detail: session === undefined ? {} : { session: session.id },
  };
}

export function recordActorAudit(db: Database.Database, actor: AuditActor, event: ActorAuditEvent): AuditLogRow {
  const detail = { ...actor.detail, ...event.detail };

  return recordAudit(db, {
    actorKind: actor.actorKind,
    actorSubject: actor.actorSubject ?? null,
    actorLabel: actor.actorLabel,
    action: event.action,
    targetKind: event.targetKind ?? null,
    targetId: event.targetId ?? null,
    detail: Object.keys(detail).length === 0 ? undefined : detail,
  });
}

export function recordConsoleAudit(
  db: Database.Database,
  request: FastifyRequest,
  event: ActorAuditEvent,
): AuditLogRow {
  return recordActorAudit(db, consoleActor(request), event);
}

export type RepeatedRefusal = "console.login.malformed" | "console.login.locked-out" | "oidc.cancelled";

export const REPEAT_WINDOW_SECONDS = 15 * 60;

interface RepeatWindow {
  nextRowAt: number;
  unrecorded: number;
}

const repeatWindows = new Map<RepeatedRefusal, RepeatWindow>();

export function recordRepeatedAudit(
  db: Database.Database,
  kind: RepeatedRefusal,
  event: AuditEvent & { detail: Record<string, unknown> },
): AuditLogRow | undefined {
  const now = Date.now();
  const window = repeatWindows.get(kind);
  if (window !== undefined && now < window.nextRowAt) {
    window.unrecorded += 1;
    return undefined;
  }

  const unrecorded = window?.unrecorded ?? 0;
  const row = recordAudit(db, unrecorded === 0 ? event : { ...event, detail: { ...event.detail, unrecorded } });
  repeatWindows.set(kind, { nextRowAt: now + REPEAT_WINDOW_SECONDS * 1000, unrecorded: 0 });
  return row;
}

export function resetRepeatedAuditForTests(): void {
  repeatWindows.clear();
}
