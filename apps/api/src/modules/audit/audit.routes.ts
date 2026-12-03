import { Router } from 'express';
import { auditLogQuerySchema, type AuditLogPage } from '@damp/shared';
import { requirePermission } from '../../lib/permissions/authorize';
import { prisma } from '../../lib/prisma';

/**
 * Department-wide activity history for administrators, newest first.
 * Filters and per-record history views are added with the audit viewer (Step 24).
 */
export const auditRouter = Router();

auditRouter.get('/', requirePermission('audit.view.all'), async (req, res) => {
  const { limit, cursor } = auditLogQuerySchema.parse(req.query);

  // Ids are time-ordered (UUID v7), so ordering by id is ordering by time
  // and gives stable pages even while new entries arrive.
  const rows = await prisma.auditLog.findMany({
    orderBy: { id: 'desc' },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: { actor: { select: { id: true, fullName: true } } },
  });

  const page = rows.slice(0, limit);
  const body: AuditLogPage = {
    items: page.map((row) => ({
      id: row.id,
      occurredAt: row.occurredAt.toISOString(),
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: row.summary,
      reason: row.reason,
      actor: row.actor,
      actorRole: row.actorRole,
      before: row.before ?? null,
      after: row.after ?? null,
    })),
    nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
  };
  res.json(body);
});
