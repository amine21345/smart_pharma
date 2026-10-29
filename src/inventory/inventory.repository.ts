import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  isNull,
  lte,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import {
  batches,
  batchIsUsable as usable,
  medicines,
  stockMovements,
} from '../db/schema.js';

export type Batch = typeof batches.$inferSelect;
export type NewBatch = typeof batches.$inferInsert;
export type NewMovement = typeof stockMovements.$inferInsert;
export type MovementType = NewMovement['type'];

export type MovementFilters = {
  medicineId?: string;
  type?: MovementType;
  from?: string;
  to?: string;
  limit: number;
  offset: number;
};

// Pharmacy scoping: batches and movements have no pharmacy_id, so every query joins
// batches -> medicines and filters on medicines.pharmacy_id. Never look one up by id alone.
@Injectable()
export class InventoryRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findMedicine(pharmacyId: string, medicineId: string, tx: Executor = this.db) {
    return tx.query.medicines.findFirst({
      where: and(
        eq(medicines.id, medicineId),
        eq(medicines.pharmacyId, pharmacyId),
        isNull(medicines.deletedAt),
      ),
    });
  }

  /** Returns undefined when the batch number already exists for this medicine. */
  async createBatch(
    data: NewBatch,
    tx: Executor = this.db,
  ): Promise<Batch | undefined> {
    const [batch] = await tx
      .insert(batches)
      .values(data)
      .onConflictDoNothing()
      .returning();
    return batch;
  }

  findBatchByNumber(
    medicineId: string,
    batchNumber: string,
    tx: Executor = this.db,
  ) {
    return tx.query.batches.findFirst({
      where: and(
        eq(batches.medicineId, medicineId),
        eq(batches.batchNumber, batchNumber),
      ),
    });
  }

  /** SELECT ... FOR UPDATE: holds the row until the transaction ends, so concurrent moves queue up. */
  async lockBatch(
    pharmacyId: string,
    batchId: string,
    tx: Executor,
  ): Promise<Batch | undefined> {
    const [batch] = await tx
      .select(getTableColumns(batches))
      .from(batches)
      .innerJoin(medicines, eq(medicines.id, batches.medicineId))
      .where(
        and(
          eq(batches.id, batchId),
          eq(medicines.pharmacyId, pharmacyId),
          isNull(medicines.deletedAt),
        ),
      )
      .for('update', { of: batches });
    return batch;
  }

  /** Usable batches with stock, earliest expiry first, locked for a sale. */
  lockUsableBatches(pharmacyId: string, medicineId: string, tx: Executor) {
    return tx
      .select(getTableColumns(batches))
      .from(batches)
      .innerJoin(medicines, eq(medicines.id, batches.medicineId))
      .where(
        and(
          eq(batches.medicineId, medicineId),
          eq(medicines.pharmacyId, pharmacyId),
          gt(batches.quantity, 0),
          usable,
        ),
      )
      .orderBy(asc(batches.expiryDate), asc(batches.receivedAt))
      .for('update', { of: batches });
  }

  async setQuantity(
    batchId: string,
    quantity: number,
    tx: Executor,
  ): Promise<Batch> {
    const [batch] = await tx
      .update(batches)
      .set({ quantity })
      .where(eq(batches.id, batchId))
      .returning();
    return batch;
  }

  async insertMovement(data: NewMovement, tx: Executor) {
    const [movement] = await tx.insert(stockMovements).values(data).returning();
    return movement;
  }

  listBatches(medicineId: string, tx: Executor = this.db) {
    return tx
      .select({
        ...getTableColumns(batches),
        expired: sql<boolean>`not (${usable})`,
      })
      .from(batches)
      .where(eq(batches.medicineId, medicineId))
      .orderBy(asc(batches.expiryDate));
  }

  listMovements(
    pharmacyId: string,
    f: MovementFilters,
    tx: Executor = this.db,
  ) {
    const conditions: (SQL | undefined)[] = [
      eq(medicines.pharmacyId, pharmacyId),
      f.medicineId ? eq(batches.medicineId, f.medicineId) : undefined,
      f.type ? eq(stockMovements.type, f.type) : undefined,
      f.from ? gte(stockMovements.createdAt, new Date(f.from)) : undefined,
      f.to ? lte(stockMovements.createdAt, new Date(f.to)) : undefined,
    ];
    return tx
      .select({
        id: stockMovements.id,
        type: stockMovements.type,
        quantity: stockMovements.quantity,
        reason: stockMovements.note,
        createdAt: stockMovements.createdAt,
        userId: stockMovements.userId,
        saleId: stockMovements.saleId,
        batchId: batches.id,
        batchNumber: batches.batchNumber,
        medicineId: medicines.id,
        medicineName: medicines.name,
      })
      .from(stockMovements)
      .innerJoin(batches, eq(batches.id, stockMovements.batchId))
      .innerJoin(medicines, eq(medicines.id, batches.medicineId))
      .where(and(...conditions))
      .orderBy(desc(stockMovements.createdAt))
      .limit(f.limit)
      .offset(f.offset);
  }

  /** Batches with stock that expire within `days` (already-expired ones included). */
  expiring(pharmacyId: string, days: number, tx: Executor = this.db) {
    return tx
      .select({
        batchId: batches.id,
        batchNumber: batches.batchNumber,
        expiryDate: batches.expiryDate,
        quantity: batches.quantity,
        daysLeft:
          sql<number>`(${batches.expiryDate} - pharmacy_today(${pharmacyId}))`.mapWith(
            Number,
          ),
        medicineId: medicines.id,
        medicineName: medicines.name,
      })
      .from(batches)
      .innerJoin(medicines, eq(medicines.id, batches.medicineId))
      .where(
        and(
          eq(medicines.pharmacyId, pharmacyId),
          isNull(medicines.deletedAt),
          gt(batches.quantity, 0),
          sql`${batches.expiryDate} <= pharmacy_today(${pharmacyId}) + ${days}::int`,
        ),
      )
      .orderBy(asc(batches.expiryDate));
  }
}
