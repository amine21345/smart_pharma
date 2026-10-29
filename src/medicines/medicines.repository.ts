import { Inject, Injectable } from '@nestjs/common';
import { and, eq, getTableColumns, ilike, isNull, or, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { batches, batchIsUsable as usable, medicines, saleItems } from '../db/schema.js';

export type Medicine = typeof medicines.$inferSelect;
export type NewMedicine = typeof medicines.$inferInsert;
export type MedicineChanges = Partial<
  Pick<NewMedicine, 'name' | 'genericName' | 'atcCode' | 'form' | 'strength' | 'minStock' | 'leadTimeDays' | 'safetyStock'>
>;

/** Usable stock = sum of non-expired batches. */
const stock = sql<number>`coalesce(sum(${batches.quantity}) filter (where ${usable}), 0)`.mapWith(Number);
/** Earliest expiry among batches that still hold stock (may be in the past: then the UI shows "expired"). */
const nearestExpiry = sql<string | null>`min(${batches.expiryDate}) filter (where ${batches.quantity} > 0)`;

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
        and(eq(medicines.id, id), eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)),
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

  async update(pharmacyId: string, id: string, data: MedicineChanges, tx: Executor = this.db) {
    const [medicine] = await tx
      .update(medicines)
      .set(data)
      .where(
        and(eq(medicines.id, id), eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)),
      )
      .returning();
    return medicine;
  }

  /** Any batch or sale line pointing at the medicine means it has history worth keeping. */
  async hasHistory(id: string, tx: Executor = this.db): Promise<boolean> {
    const [row] = await tx.execute<{ has: boolean }>(
      sql`select exists(select 1 from ${batches} where ${batches.medicineId} = ${id})
              or exists(select 1 from ${saleItems} where ${saleItems.medicineId} = ${id}) as has`,
    ).then((r) => r.rows);
    return row.has;
  }

  async softDelete(id: string, tx: Executor = this.db) {
    await tx.update(medicines).set({ deletedAt: new Date() }).where(eq(medicines.id, id));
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
