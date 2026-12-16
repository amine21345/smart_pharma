import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  getTableColumns,
  ilike,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import {
  batches,
  batchIsUsable as usable,
  medicines,
  priceChanges,
  saleItems,
  users,
} from '../db/schema.js';

export type Medicine = typeof medicines.$inferSelect;
export type NewMedicine = typeof medicines.$inferInsert;
export type MedicineChanges = Partial<
  Pick<
    NewMedicine,
    | 'name'
    | 'genericName'
    | 'atcCode'
    | 'form'
    | 'strength'
    | 'minStock'
    | 'leadTimeDays'
    | 'shelfLifeDays'
    | 'safetyStock'
    | 'sellingPrice'
    | 'taxRate'
    | 'gtin'
    | 'prescriptionRequired'
    | 'packSize'
    | 'sellBy'
  >
>;
export type NewPriceChange = typeof priceChanges.$inferInsert;

/** Usable stock = sum of non-expired batches. */
const stock =
  sql<number>`coalesce(sum(${batches.quantity}) filter (where ${usable}), 0)`.mapWith(
    Number,
  );
/** Earliest expiry among batches that still hold stock (may be in the past: then the UI shows "expired"). */
const nearestExpiry = sql<
  string | null
>`min(${batches.expiryDate}) filter (where ${batches.quantity} > 0)`;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

@Injectable()
export class MedicinesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Medicines with stock + nearestExpiry + total. */
  list(
    pharmacyId: string,
    f: { search?: string; lowStock?: boolean; limit: number; offset: number },
    tx: Executor = this.db,
  ) {
    const term = f.search && `%${escapeLike(f.search)}%`;
    return this.withStock(tx)
      .where(
        and(
          eq(medicines.pharmacyId, pharmacyId),
          isNull(medicines.deletedAt),
          term
            ? or(
                ilike(medicines.name, term),
                ilike(medicines.genericName, term),
                ilike(medicines.atcCode, term),
                eq(medicines.gtin, f.search!), // barcode scans match exactly
              )
            : undefined,
        ),
      )
      .groupBy(medicines.id)
      .having(f.lowStock ? sql`${stock} < ${medicines.minStock}` : undefined)
      .orderBy(medicines.name)
      .limit(f.limit)
      .offset(f.offset);
  }

  async findById(pharmacyId: string, id: string, tx: Executor = this.db) {
    const [row] = await this.withStock(tx)
      .where(
        and(
          eq(medicines.id, id),
          eq(medicines.pharmacyId, pharmacyId),
          isNull(medicines.deletedAt),
        ),
      )
      .groupBy(medicines.id);
    if (!row) return undefined;
    const { total: _, ...medicine } = row;
    return medicine;
  }

  async create(data: NewMedicine, tx: Executor = this.db): Promise<Medicine> {
    const [medicine] = await tx.insert(medicines).values(data).returning();
    return medicine;
  }

  async update(
    pharmacyId: string,
    id: string,
    data: MedicineChanges,
    tx: Executor = this.db,
  ) {
    const [medicine] = await tx
      .update(medicines)
      .set(data)
      .where(
        and(
          eq(medicines.id, id),
          eq(medicines.pharmacyId, pharmacyId),
          isNull(medicines.deletedAt),
        ),
      )
      .returning();
    return medicine;
  }

  /** Current price and tax, row-locked so concurrent edits record a correct "old" value. */
  async lockPrice(pharmacyId: string, id: string, tx: Executor) {
    const [row] = await tx
      .select({
        sellingPrice: medicines.sellingPrice,
        taxRate: medicines.taxRate,
      })
      .from(medicines)
      .where(
        and(
          eq(medicines.id, id),
          eq(medicines.pharmacyId, pharmacyId),
          isNull(medicines.deletedAt),
        ),
      )
      .for('update');
    return row;
  }

  async insertPriceChange(data: NewPriceChange, tx: Executor = this.db) {
    await tx.insert(priceChanges).values(data);
  }

  priceHistory(medicineId: string, limit: number, tx: Executor = this.db) {
    return tx
      .select({
        oldPrice: priceChanges.oldPrice,
        newPrice: priceChanges.newPrice,
        oldTaxRate: priceChanges.oldTaxRate,
        newTaxRate: priceChanges.newTaxRate,
        userName: users.fullName,
        changedAt: priceChanges.changedAt,
      })
      .from(priceChanges)
      .leftJoin(users, eq(users.id, priceChanges.userId))
      .where(eq(priceChanges.medicineId, medicineId))
      .orderBy(desc(priceChanges.changedAt))
      .limit(limit);
  }

  priceKeys(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({
        id: medicines.id,
        name: medicines.name,
        atcCode: medicines.atcCode,
        gtin: medicines.gtin,
      })
      .from(medicines)
      .where(
        and(eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)),
      );
  }

  /** Any batch or sale line pointing at the medicine means it has history worth keeping. */
  async hasHistory(id: string, tx: Executor = this.db): Promise<boolean> {
    const [row] = await tx
      .execute<{ has: boolean }>(
        sql`select exists(select 1 from ${batches} where ${batches.medicineId} = ${id})
              or exists(select 1 from ${saleItems} where ${saleItems.medicineId} = ${id}) as has`,
      )
      .then((r) => r.rows);
    return row.has;
  }

  async softDelete(id: string, tx: Executor = this.db) {
    await tx
      .update(medicines)
      .set({ deletedAt: new Date() })
      .where(eq(medicines.id, id));
  }

  async hardDelete(id: string, tx: Executor = this.db) {
    await tx.delete(medicines).where(eq(medicines.id, id));
  }

  /** `total` = matching rows before limit/offset, for paging. */
  private withStock(tx: Executor) {
    return tx
      .select({
        ...getTableColumns(medicines),
        stock,
        nearestExpiry,
        total: sql<number>`count(*) over ()`.mapWith(Number),
      })
      .from(medicines)
      .leftJoin(batches, eq(batches.medicineId, medicines.id))
      .$dynamic();
  }
}
