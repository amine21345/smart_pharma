import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB, type Db, type Executor } from '../db/db.module.js';
import {
  batches,
  medicines,
  stockCountLines,
  stockCounts,
  users,
} from '../db/schema.js';

export type StockCount = typeof stockCounts.$inferSelect;
export type Scope =
  | { kind: 'full' }
  | { kind: 'medicines'; medicineIds: string[] }
  | { kind: 'location'; location: string }
  | { kind: 'stale'; days: number }; // medicines not in an approved count for `days` days

const closer = alias(users, 'closer');

@Injectable()
export class StockCountsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Batches with stock in the scope (expired and recalled included: they are on a shelf too). */
  scopeBatchIds(pharmacyId: string, scope: Scope, tx: Executor = this.db) {
    const filter =
      scope.kind === 'medicines'
        ? inArray(batches.medicineId, scope.medicineIds)
        : scope.kind === 'location'
          ? sql`lower(trim(${batches.location})) = lower(trim(${scope.location}))`
          : scope.kind === 'stale'
            ? sql`${batches.medicineId} not in (
                select b2.medicine_id from stock_count_lines l
                join stock_counts c on c.id = l.stock_count_id
                join batches b2 on b2.id = l.batch_id
                where c.pharmacy_id = ${pharmacyId} and c.status = 'approved'
                  and c.closed_at >= now() - make_interval(days => ${scope.days}::int))`
            : undefined;
    return tx
      .select({ id: batches.id })
      .from(batches)
      .innerJoin(medicines, eq(medicines.id, batches.medicineId))
      .where(
        and(
          eq(medicines.pharmacyId, pharmacyId),
          isNull(medicines.deletedAt),
          gt(batches.quantity, 0),
          filter,
        ),
      );
  }

  async create(
    data: typeof stockCounts.$inferInsert,
    batchIds: string[],
    tx: Executor,
  ): Promise<StockCount> {
    const [count] = await tx.insert(stockCounts).values(data).returning();
    await tx
      .insert(stockCountLines)
      .values(batchIds.map((batchId) => ({ stockCountId: count.id, batchId })));
    return count;
  }

  find(pharmacyId: string, id: string, tx: Executor = this.db) {
    return tx.query.stockCounts.findFirst({
      where: and(eq(stockCounts.id, id), eq(stockCounts.pharmacyId, pharmacyId)),
    });
  }

  async lock(pharmacyId: string, id: string, tx: Executor) {
    const [count] = await tx
      .select()
      .from(stockCounts)
      .where(and(eq(stockCounts.id, id), eq(stockCounts.pharmacyId, pharmacyId)))
      .for('update');
    return count as StockCount | undefined;
  }

  /** Lines with their batch and medicine, by medicine name then expiry (shelf order is unknown). */
  lines(countId: string, tx: Executor = this.db) {
    return tx
      .select({
        id: stockCountLines.id,
        batchId: batches.id,
        batchNumber: batches.batchNumber,
        expiryDate: batches.expiryDate,
        location: batches.location,
        unitCost: sql<number | null>`${batches.unitCost}`.mapWith(Number),
        current: batches.quantity, // live quantity (only shown on review)
        recalled: sql<boolean>`${batches.recalledAt} is not null`,
        medicineId: medicines.id,
        medicineName: medicines.name,
        gtin: medicines.gtin,
        expected: stockCountLines.expected,
        counted: stockCountLines.counted,
        countedAt: stockCountLines.countedAt,
        countedBy: users.fullName,
        adjusted: stockCountLines.adjusted,
      })
      .from(stockCountLines)
      .innerJoin(batches, eq(batches.id, stockCountLines.batchId))
      .innerJoin(medicines, eq(medicines.id, batches.medicineId))
      .leftJoin(users, eq(users.id, stockCountLines.countedBy))
      .where(eq(stockCountLines.stockCountId, countId))
      .orderBy(asc(medicines.name), asc(batches.expiryDate));
  }

  /** Counted = what is on the shelf now; expected = the batch quantity at this same moment. */
  async setCounted(
    countId: string,
    lineId: string,
    counted: number | null,
    userId: string,
    tx: Executor = this.db,
  ) {
    const [line] = await tx
      .update(stockCountLines)
      .set(
        counted === null
          ? { counted: null, expected: null, countedBy: null, countedAt: null }
          : {
              counted,
              expected: sql`(select quantity from batches where id = ${stockCountLines.batchId})`,
              countedBy: userId,
              countedAt: new Date(),
            },
      )
      .where(
        and(
          eq(stockCountLines.id, lineId),
          eq(stockCountLines.stockCountId, countId),
          sql`exists (select 1 from stock_counts where id = ${countId} and status = 'open')`,
        ),
      )
      .returning({ id: stockCountLines.id });
    return line;
  }

  async setAdjusted(lineId: string, adjusted: number, tx: Executor) {
    await tx.update(stockCountLines).set({ adjusted }).where(eq(stockCountLines.id, lineId));
  }

  /** Only an open count closes; false if it was closed meanwhile. */
  async close(
    id: string,
    status: 'approved' | 'cancelled',
    userId: string,
    tx: Executor = this.db,
  ) {
    const rows = await tx
      .update(stockCounts)
      .set({ status, closedBy: userId, closedAt: new Date() })
      .where(and(eq(stockCounts.id, id), eq(stockCounts.status, 'open')))
      .returning({ id: stockCounts.id });
    return rows.length > 0;
  }

  /** History, newest first: progress, and the value of what approval added / removed (at unit cost). */
  list(pharmacyId: string, tx: Executor = this.db) {
    const adj = stockCountLines.adjusted;
    const cost = batches.unitCost;
    return tx
      .select({
        id: stockCounts.id,
        status: stockCounts.status,
        scope: stockCounts.scope,
        note: stockCounts.note,
        createdAt: stockCounts.createdAt,
        createdBy: users.fullName,
        closedAt: stockCounts.closedAt,
        closedBy: closer.fullName,
        lines: sql<number>`count(${stockCountLines.id})`.mapWith(Number),
        counted: sql<number>`count(${stockCountLines.counted})`.mapWith(Number),
        gainValue: sql<number>`coalesce(sum(${adj} * ${cost}) filter (where ${adj} > 0), 0)`.mapWith(Number),
        lossValue: sql<number>`coalesce(sum(${adj} * ${cost}) filter (where ${adj} < 0), 0)`.mapWith(Number), // negative
      })
      .from(stockCounts)
      .leftJoin(stockCountLines, eq(stockCountLines.stockCountId, stockCounts.id))
      .leftJoin(batches, eq(batches.id, stockCountLines.batchId))
      .leftJoin(users, eq(users.id, stockCounts.createdBy))
      .leftJoin(closer, eq(closer.id, stockCounts.closedBy))
      .where(eq(stockCounts.pharmacyId, pharmacyId))
      .groupBy(stockCounts.id, users.fullName, closer.fullName)
      .orderBy(desc(stockCounts.createdAt))
      .limit(100);
  }
}
