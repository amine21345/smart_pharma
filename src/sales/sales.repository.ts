import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, exists, gte, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { batches, medicines, saleItems, sales, users } from '../db/schema.js';

export type Sale = typeof sales.$inferSelect;
export type NewSale = typeof sales.$inferInsert;
export type NewSaleItem = typeof saleItems.$inferInsert;
export type SaleSource = Sale['source'];

export type SaleFilters = { from?: string; to?: string; source?: SaleSource; medicineId?: string };

/** `from`/`to` are inclusive UTC dates (YYYY-MM-DD). */
const dateRange = (f: { from?: string; to?: string }): (SQL | undefined)[] => [
  f.from ? gte(sales.soldAt, new Date(`${f.from}T00:00:00Z`)) : undefined,
  f.to ? lt(sales.soldAt, new Date(Date.parse(`${f.to}T00:00:00Z`) + 86_400_000)) : undefined,
];

@Injectable()
export class SalesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(data: NewSale, tx: Executor = this.db): Promise<Sale> {
    const [sale] = await tx.insert(sales).values(data).returning();
    return sale;
  }

  async insertMany(rows: NewSale[], tx: Executor = this.db) {
    if (rows.length) await tx.insert(sales).values(rows);
  }

  async insertItems(rows: NewSaleItem[], tx: Executor = this.db) {
    if (rows.length) await tx.insert(saleItems).values(rows);
  }

  /** Locks the sale so two voids can't both put the stock back. */
  async lock(pharmacyId: string, saleId: string, tx: Executor) {
    const [sale] = await tx
      .select()
      .from(sales)
      .where(and(eq(sales.id, saleId), eq(sales.pharmacyId, pharmacyId)))
      .for('update');
    return sale;
  }

  rawItems(saleId: string, tx: Executor = this.db) {
    return tx.select().from(saleItems).where(eq(saleItems.saleId, saleId));
  }

  async setVoided(saleId: string, tx: Executor) {
    await tx.update(sales).set({ voidedAt: new Date() }).where(eq(sales.id, saleId));
  }

  /** One page of sales, newest first; `total` = all matching sales. */
  list(
    pharmacyId: string,
    f: SaleFilters & { id?: string; limit: number; offset: number },
    tx: Executor = this.db,
  ) {
    return tx
      .select({
        id: sales.id,
        soldAt: sales.soldAt,
        source: sales.source,
        userName: users.fullName,
        voidedAt: sales.voidedAt,
        total: sql<number>`count(*) over ()`.mapWith(Number),
      })
      .from(sales)
      .leftJoin(users, eq(users.id, sales.userId))
      .where(
        and(
          eq(sales.pharmacyId, pharmacyId),
          f.id ? eq(sales.id, f.id) : undefined,
          f.source ? eq(sales.source, f.source) : undefined,
          ...dateRange(f),
          f.medicineId
            ? exists(
                tx
                  .select({ one: sql`1` })
                  .from(saleItems)
                  .where(and(eq(saleItems.saleId, sales.id), eq(saleItems.medicineId, f.medicineId))),
              )
            : undefined,
        ),
      )
      .orderBy(desc(sales.soldAt), desc(sales.createdAt))
      .limit(f.limit)
      .offset(f.offset);
  }

  async itemsFor(saleIds: string[], tx: Executor = this.db) {
    if (!saleIds.length) return [];
    return tx
      .select({
        saleId: saleItems.saleId,
        medicineId: saleItems.medicineId,
        medicineName: medicines.name,
        batchNumber: batches.batchNumber,
        quantity: saleItems.quantity,
      })
      .from(saleItems)
      .innerJoin(medicines, eq(medicines.id, saleItems.medicineId))
      .leftJoin(batches, eq(batches.id, saleItems.batchId))
      .where(inArray(saleItems.saleId, saleIds))
      .orderBy(medicines.name);
  }

  /** Units sold per day/week/month (UTC, weeks start Monday). Voided sales excluded. */
  summary(
    pharmacyId: string,
    f: { groupBy: 'day' | 'week' | 'month'; medicineId?: string; from?: string; to?: string },
    tx: Executor = this.db,
  ) {
    return tx
      .select({
        period: sql<string>`to_char(date_trunc(${f.groupBy}, ${sales.soldAt} at time zone 'UTC'), 'YYYY-MM-DD')`,
        units: sql<number>`round(sum(${saleItems.quantity}), 2)`.mapWith(Number),
      })
      .from(saleItems)
      .innerJoin(sales, eq(sales.id, saleItems.saleId))
      .where(
        and(
          eq(sales.pharmacyId, pharmacyId),
          isNull(sales.voidedAt),
          f.medicineId ? eq(saleItems.medicineId, f.medicineId) : undefined,
          ...dateRange(f),
        ),
      )
      .groupBy(sql`1`) // by position: the bucket expression has a bound parameter
      .orderBy(sql`1`);
  }

  // --- CSV import ---

  medicineKeys(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({ id: medicines.id, name: medicines.name, atcCode: medicines.atcCode })
      .from(medicines)
      .where(and(eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)));
  }

  async importedDates(pharmacyId: string, tx: Executor = this.db): Promise<Set<string>> {
    const rows = await tx
      .selectDistinct({ day: sql<string>`to_char(${sales.soldAt} at time zone 'UTC', 'YYYY-MM-DD')` })
      .from(sales)
      .where(and(eq(sales.pharmacyId, pharmacyId), eq(sales.source, 'import'), isNull(sales.voidedAt)));
    return new Set(rows.map((r) => r.day));
  }

  /** Serializes imports per pharmacy for the rest of the transaction (prevents double imports). */
  async lockImports(pharmacyId: string, tx: Executor) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'sales-import:' + pharmacyId}))`);
  }
}
