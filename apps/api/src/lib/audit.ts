import type { Request } from 'express';
import type { Prisma, PrismaClient } from '../generated/prisma/client';

export interface AuditEntry {
  /** Dotted name, e.g. "auth.password_changed", "attendance.updated". */
  action: string;
  entityType: string;
  entityId?: string | null;
  /** One readable sentence describing what happened. */
  summary: string;
  /** Null when the system itself, or a not-yet-signed-in person, acted. */
  actorId?: string | null;
  actorRole?: string | null;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  reason?: string | null;
  offeringId?: string | null;
  semesterId?: string | null;
  batchId?: string | null;
  requestId?: string | null;
  ipAddress?: string | null;
}

/** The "who and from where" fields of an entry, taken from the request. */
export type AuditActor = Pick<AuditEntry, 'actorId' | 'actorRole' | 'requestId' | 'ipAddress'>;

/** Either the shared client or a transaction client. */
export type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Writes one audit entry. Pass the transaction client when the entry
 * describes a change made in that transaction, so both succeed or fail together.
 */
export async function recordAudit(db: Db, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      summary: entry.summary,
      actorId: entry.actorId ?? null,
      actorRole: entry.actorRole ?? null,
      before: entry.before,
      after: entry.after,
      reason: entry.reason ?? null,
      offeringId: entry.offeringId ?? null,
      semesterId: entry.semesterId ?? null,
      batchId: entry.batchId ?? null,
      requestId: entry.requestId ?? null,
      ipAddress: entry.ipAddress ?? null,
    },
  });
}

/**
 * The "who and from where" part of an audit entry, taken from the request.
 * Spread it into `recordAudit`:
 *
 *   await recordAudit(tx, { ...auditActor(req), action: 'room.updated', ... })
 */
export function auditActor(
  req: Request,
): Pick<AuditEntry, 'actorId' | 'actorRole' | 'requestId' | 'ipAddress'> {
  return {
    actorId: req.actor?.userId ?? null,
    actorRole: req.actor?.auditRole ?? null,
    requestId: req.id ? String(req.id) : null,
    ipAddress: req.ip ?? null,
  };
}
