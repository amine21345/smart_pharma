import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, lt, type SQL, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { auditLog, pharmacyDayStart, users } from '../db/schema.js';

/**
 * Sensitive actions recorded (plans/phase-19-reports-audit.md):
 * medicine.price, medicine.delete, sale.discount (above the staff limit), sale.void, sale.return,
 * stock.adjust, stock.write_off, stock.write_off_expired, stock.recall, stock.recall_lifted,
 * count.approve, count.cancel, member.add, member.role, member.remove, pharmacy.settings,
 * order.send, order.receive, order.delete, anomaly.resolve.
 */
export type AuditEntry = {
  pharmacyId: string;
  userId: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
};

export type AuditFilters = {
  action?: string;
  entity?: string;
  entityId?: string;
  userId?: string;
  from?: string; // pharmacy-local YYYY-MM-DD
  to?: string;
  limit: number;
  offset: number;
};

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Always pass the transaction of the change itself, so the entry exists if and only if the change does. */
  async record(entry: AuditEntry, tx: Executor) {
    await tx.insert(auditLog).values({
      ...entry,
      entityId: entry.entityId ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
    });
  }

  list(pharmacyId: string, f: AuditFilters) {
    const conditions: (SQL | undefined)[] = [
      eq(auditLog.pharmacyId, pharmacyId),
      f.action ? eq(auditLog.action, f.action) : undefined,
      f.entity ? eq(auditLog.entity, f.entity) : undefined,
      f.entityId ? eq(auditLog.entityId, f.entityId) : undefined,
      f.userId ? eq(auditLog.userId, f.userId) : undefined,
      f.from ? gte(auditLog.createdAt, pharmacyDayStart(pharmacyId, f.from)) : undefined,
      f.to ? lt(auditLog.createdAt, pharmacyDayStart(pharmacyId, sql`${f.to}::date + 1`)) : undefined,
    ];
    return this.db
      .select({
        id: auditLog.id,
        createdAt: auditLog.createdAt,
        userId: auditLog.userId,
        userName: users.fullName,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        before: auditLog.before,
        after: auditLog.after,
        matching: sql<number>`count(*) over ()`.mapWith(Number),
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(and(...conditions))
      .orderBy(desc(auditLog.createdAt))
      .limit(f.limit)
      .offset(f.offset);
  }
}
