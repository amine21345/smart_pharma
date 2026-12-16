import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lt,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import {
  batches,
  medicines,
  payments,
  pharmacies,
  pharmacyDayStart,
  saleItems,
  saleReturnItems,
  saleReturns,
  sales,
  users,
} from '../db/schema.js';

export type Sale = typeof sales.$inferSelect;
export type NewSale = typeof sales.$inferInsert;
export type NewSaleItem = typeof saleItems.$inferInsert;
export type NewPayment = typeof payments.$inferInsert;
export type NewSaleReturn = typeof saleReturns.$inferInsert;
export type NewSaleReturnItem = typeof saleReturnItems.$inferInsert;
export type SaleSource = Sale['source'];

export type SaleFilters = {
  from?: string;
  to?: string;
  source?: SaleSource;
  medicineId?: string;
};

/** `from`/`to` are inclusive dates (YYYY-MM-DD) in the pharmacy's timezone. */
const dateRange = (
  pharmacyId: string,
  f: { from?: string; to?: string },
): (SQL | undefined)[] => [
  f.from ? gte(sales.soldAt, pharmacyDayStart(pharmacyId, f.from)) : undefined,
  f.to
    ? lt(sales.soldAt, pharmacyDayStart(pharmacyId, sql`${f.to}::date + 1`))
    : undefined,
];
/** A timestamp as the pharmacy's local time, for day buckets. */
const local = (pharmacyId: string) =>
  sql`${sales.soldAt} at time zone (select ${pharmacies.timezone} from ${pharmacies} where ${pharmacies.id} = ${pharmacyId})`;
const nullableNumber = (v: unknown) => (v === null ? null : Number(v));
/** What a line brought in: gross - discount for app sales, quantity × price for imported history. */
export const lineRevenue = sql`coalesce(${saleItems.gross} - coalesce(${saleItems.discount}, 0), ${saleItems.quantity} * ${saleItems.unitPrice})`;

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
    await tx
      .update(sales)
      .set({ voidedAt: new Date() })
      .where(eq(sales.id, saleId));
  }

  /** One page of sales, newest first; `matching` = all matching sales. */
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
        total: sales.total,
        taxTotal: sales.taxTotal,
        discount: sales.discount,
        receiptNumber: sales.receiptNumber,
        prescriptionRef: sales.prescriptionRef,
        cashSessionId: sales.cashSessionId,
        matching: sql<number>`count(*) over ()`.mapWith(Number),
      })
      .from(sales)
      .leftJoin(users, eq(users.id, sales.userId))
      .where(
        and(
          eq(sales.pharmacyId, pharmacyId),
          f.id ? eq(sales.id, f.id) : undefined,
          f.source ? eq(sales.source, f.source) : undefined,
          ...dateRange(pharmacyId, f),
          f.medicineId
            ? exists(
                tx
                  .select({ one: sql`1` })
                  .from(saleItems)
                  .where(
                    and(
                      eq(saleItems.saleId, sales.id),
                      eq(saleItems.medicineId, f.medicineId),
                    ),
                  ),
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
        id: saleItems.id,
        saleId: saleItems.saleId,
        medicineId: saleItems.medicineId,
        medicineName: medicines.name,
        batchNumber: batches.batchNumber,
        quantity: saleItems.quantity,
        unitPrice: saleItems.unitPrice,
        taxRate: saleItems.taxRate,
        gross: saleItems.gross,
        discount: saleItems.discount,
        returnedQuantity:
          sql<number>`(select coalesce(sum(${saleReturnItems.quantity}), 0) from ${saleReturnItems}
          where ${saleReturnItems.saleItemId} = ${saleItems.id})`.mapWith(
            Number,
          ),
      })
      .from(saleItems)
      .innerJoin(medicines, eq(medicines.id, saleItems.medicineId))
      .leftJoin(batches, eq(batches.id, saleItems.batchId))
      .where(inArray(saleItems.saleId, saleIds))
      .orderBy(medicines.name);
  }

  /**
   * Units and revenue per day/week/month (pharmacy's timezone, weeks start Monday). Voided sales excluded.
   * Revenue = Σ line revenue (after discounts, before returns); null when no line has a price (e.g. Kaggle history).
   */
  summary(
    pharmacyId: string,
    f: {
      groupBy: 'day' | 'week' | 'month';
      medicineId?: string;
      from?: string;
      to?: string;
    },
    tx: Executor = this.db,
  ) {
    return tx
      .select({
        period: sql<string>`to_char(date_trunc(${f.groupBy}, ${local(pharmacyId)}), 'YYYY-MM-DD')`,
        units: sql<number>`round(sum(${saleItems.quantity}), 2)`.mapWith(
          Number,
        ),
        revenue: sql<number | null>`round(sum(${lineRevenue}), 3)`.mapWith(
          nullableNumber,
        ),
      })
      .from(saleItems)
      .innerJoin(sales, eq(sales.id, saleItems.saleId))
      .where(
        and(
          eq(sales.pharmacyId, pharmacyId),
          isNull(sales.voidedAt),
          f.medicineId ? eq(saleItems.medicineId, f.medicineId) : undefined,
          ...dateRange(pharmacyId, f),
        ),
      )
      .groupBy(sql`1`) // by position: the bucket expression has a bound parameter
      .orderBy(sql`1`);
  }

  /** Price inputs for a sale's snapshot. */
  priceInfo(pharmacyId: string, medicineIds: string[], tx: Executor) {
    return tx
      .select({
        id: medicines.id,
        name: medicines.name,
        sellingPrice: medicines.sellingPrice,
        packSize: medicines.packSize,
        taxRate: medicines.taxRate,
        prescriptionRequired: medicines.prescriptionRequired,
      })
      .from(medicines)
      .where(
        and(
          eq(medicines.pharmacyId, pharmacyId),
          inArray(medicines.id, medicineIds),
          isNull(medicines.deletedAt),
        ),
      );
  }

  async finish(
    saleId: string,
    data: Pick<
      NewSale,
      'total' | 'taxTotal' | 'discount' | 'receiptNumber' | 'prescriptionRef'
    >,
    tx: Executor,
  ) {
    await tx.update(sales).set(data).where(eq(sales.id, saleId));
  }

  /** Next receipt number. Row-locks the pharmacy until commit, so numbers have no gaps and no repeats. */
  async nextReceiptNumber(pharmacyId: string, tx: Executor): Promise<number> {
    const [row] = await tx
      .update(pharmacies)
      .set({ lastReceiptNumber: sql`${pharmacies.lastReceiptNumber} + 1` })
      .where(eq(pharmacies.id, pharmacyId))
      .returning({ n: pharmacies.lastReceiptNumber });
    return row.n;
  }

  async insertPayments(rows: NewPayment[], tx: Executor) {
    if (rows.length) await tx.insert(payments).values(rows);
  }

  paymentsFor(saleIds: string[], tx: Executor = this.db) {
    if (!saleIds.length) return Promise.resolve([]);
    return tx
      .select({
        saleId: payments.saleId,
        method: payments.method,
        amount: payments.amount,
      })
      .from(payments)
      .where(inArray(payments.saleId, saleIds));
  }

  // --- returns ---

  async insertReturn(data: NewSaleReturn, tx: Executor) {
    const [row] = await tx.insert(saleReturns).values(data).returning();
    return row;
  }

  async insertReturnItems(rows: NewSaleReturnItem[], tx: Executor) {
    if (rows.length) await tx.insert(saleReturnItems).values(rows);
  }

  /** Units already returned per sale item. */
  async returnedQuantities(
    saleId: string,
    tx: Executor,
  ): Promise<Map<string, number>> {
    const rows = await tx
      .select({
        saleItemId: saleReturnItems.saleItemId,
        quantity: sql<number>`sum(${saleReturnItems.quantity})`.mapWith(Number),
      })
      .from(saleReturnItems)
      .innerJoin(saleItems, eq(saleItems.id, saleReturnItems.saleItemId))
      .where(eq(saleItems.saleId, saleId))
      .groupBy(saleReturnItems.saleItemId);
    return new Map(rows.map((r) => [r.saleItemId, r.quantity]));
  }

  returnsFor(saleIds: string[], tx: Executor = this.db) {
    if (!saleIds.length) return Promise.resolve([]);
    return tx
      .select({
        id: saleReturns.id,
        saleId: saleReturns.saleId,
        reason: saleReturns.reason,
        refundMethod: saleReturns.refundMethod,
        refundAmount: saleReturns.refundAmount,
        userName: users.fullName,
        createdAt: saleReturns.createdAt,
      })
      .from(saleReturns)
      .leftJoin(users, eq(users.id, saleReturns.userId))
      .where(inArray(saleReturns.saleId, saleIds))
      .orderBy(saleReturns.createdAt);
  }

  // --- CSV import ---

  medicineKeys(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({
        id: medicines.id,
        name: medicines.name,
        atcCode: medicines.atcCode,
      })
      .from(medicines)
      .where(
        and(eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)),
      );
  }

  async importedDates(
    pharmacyId: string,
    tx: Executor = this.db,
  ): Promise<Set<string>> {
    const rows = await tx
      .selectDistinct({
        day: sql<string>`to_char(${local(pharmacyId)}, 'YYYY-MM-DD')`,
      })
      .from(sales)
      .where(
        and(
          eq(sales.pharmacyId, pharmacyId),
          eq(sales.source, 'import'),
          isNull(sales.voidedAt),
        ),
      );
    return new Set(rows.map((r) => r.day));
  }

  /** Serializes imports per pharmacy for the rest of the transaction (prevents double imports). */
  async lockImports(pharmacyId: string, tx: Executor) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${'sales-import:' + pharmacyId}))`,
    );
  }
}
