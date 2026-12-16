import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNotNull,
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
export type MovementCategory = NonNullable<NewMovement['category']>;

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
        expired: sql<boolean>`${batches.expiryDate} < medicine_today(${batches.medicineId})`,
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
        category: stockMovements.category,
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

  /** Batches with stock that expire within `days` (already-expired ones included). Recalled ones have their own alert. */
  expiring(pharmacyId: string, days: number, tx: Executor = this.db) {
    return tx
      .select({
        batchId: batches.id,
        batchNumber: batches.batchNumber,
        expiryDate: batches.expiryDate,
        quantity: batches.quantity,
        unitCost: sql<number | null>`${batches.unitCost}`.mapWith(Number),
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
          isNull(batches.recalledAt),
          sql`${batches.expiryDate} <= pharmacy_today(${pharmacyId}) + ${days}::int`,
        ),
      )
      .orderBy(asc(batches.expiryDate));
  }

  /** Recalled batches still holding stock: alerted until written off or returned. */
  recalled(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({
        batchId: batches.id,
        batchNumber: batches.batchNumber,
        expiryDate: batches.expiryDate,
        quantity: batches.quantity,
        recalledAt: batches.recalledAt,
        recallNote: batches.recallNote,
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
          isNotNull(batches.recalledAt),
        ),
      )
      .orderBy(asc(batches.recalledAt));
  }

  /** Expired, non-recalled batches with stock (optionally only `ids`), locked for a write-off. Recalled ones are written off as recalled. */
  lockExpiredBatches(pharmacyId: string, ids: string[] | undefined, tx: Executor) {
    return tx
      .select(getTableColumns(batches))
      .from(batches)
      .innerJoin(medicines, eq(medicines.id, batches.medicineId))
      .where(
        and(
          eq(medicines.pharmacyId, pharmacyId),
          gt(batches.quantity, 0),
          isNull(batches.recalledAt),
          sql`${batches.expiryDate} < pharmacy_today(${pharmacyId})`,
          ids ? inArray(batches.id, ids) : undefined,
        ),
      )
      .orderBy(asc(batches.expiryDate))
      .for('update', { of: batches });
  }

  /** Update one batch of this pharmacy; undefined if it isn't one. */
  async updateBatch(
    pharmacyId: string,
    batchId: string,
    data: Partial<Pick<NewBatch, 'location' | 'recalledAt' | 'recallNote'>>,
    tx: Executor = this.db,
  ): Promise<Batch | undefined> {
    const [batch] = await tx
      .update(batches)
      .set(data)
      .where(
        and(
          eq(batches.id, batchId),
          inArray(
            batches.medicineId,
            tx
              .select({ id: medicines.id })
              .from(medicines)
              .where(eq(medicines.pharmacyId, pharmacyId)),
          ),
        ),
      )
      .returning();
    return batch;
  }
}
