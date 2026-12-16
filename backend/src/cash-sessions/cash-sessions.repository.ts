import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  getTableColumns,
  gte,
  isNull,
  lt,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { cashSessions, pharmacyDayStart, users } from '../db/schema.js';

export type CashSession = typeof cashSessions.$inferSelect;
export type NewCashSession = typeof cashSessions.$inferInsert;

const cashSessionColumns = getTableColumns(cashSessions);
const n = (v: unknown) => Number(v ?? 0);
const byMethod = (rows: Record<string, unknown>[]) =>
  rows.map((r) => ({ method: r.method as string, amount: n(r.amount) }));

/** Which sales and returns a report covers: one till, or one pharmacy day. */
export type Scope = { sessionId: string } | { pharmacyId: string; day: string };

@Injectable()
export class CashSessionsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(
    data: NewCashSession,
    tx: Executor = this.db,
  ): Promise<CashSession> {
    const [session] = await tx.insert(cashSessions).values(data).returning();
    return session;
  }

  /** The user's open till. `lock`: 'share' for a sale (blocks a close until it commits), 'update' to close it. */
  async findOpen(
    pharmacyId: string,
    userId: string,
    tx: Executor = this.db,
    lock?: 'share' | 'update',
  ) {
    const q = tx
      .select()
      .from(cashSessions)
      .where(
        and(
          eq(cashSessions.pharmacyId, pharmacyId),
          eq(cashSessions.userId, userId),
          isNull(cashSessions.closedAt),
        ),
      )
      .$dynamic();
    const [session] = await (lock ? q.for(lock) : q);
    return session;
  }

  async findById(
    pharmacyId: string,
    id: string,
    tx: Executor = this.db,
    lock?: 'share' | 'update',
  ) {
    const q = tx
      .select({ ...cashSessionColumns, userName: users.fullName })
      .from(cashSessions)
      .leftJoin(users, eq(users.id, cashSessions.userId))
      .where(
        and(eq(cashSessions.id, id), eq(cashSessions.pharmacyId, pharmacyId)),
      )
      .$dynamic();
    const [session] = await (lock ? q.for(lock, { of: cashSessions }) : q);
    return session;
  }

  async close(
    id: string,
    data: { expectedCash: number; countedCash: number; note?: string },
    tx: Executor,
  ) {
    const [session] = await tx
      .update(cashSessions)
      .set({ ...data, closedAt: new Date() })
      .where(eq(cashSessions.id, id))
      .returning();
    return session;
  }

  /** Tills opened on a pharmacy day, newest first. */
  listForDay(pharmacyId: string, day: string, tx: Executor = this.db) {
    return tx
      .select({ ...cashSessionColumns, userName: users.fullName })
      .from(cashSessions)
      .leftJoin(users, eq(users.id, cashSessions.userId))
      .where(
        and(
          eq(cashSessions.pharmacyId, pharmacyId),
          gte(cashSessions.openedAt, pharmacyDayStart(pharmacyId, day)),
          lt(
            cashSessions.openedAt,
            pharmacyDayStart(pharmacyId, sql`${day}::date + 1`),
          ),
        ),
      )
      .orderBy(desc(cashSessions.openedAt));
  }

  /**
   * Sales (voided ones left out), returns, payments and refunds per method for a till or a day.
   * A day covers app sales by sale time and returns by return time, in the pharmacy's timezone.
   */
  async report(scope: Scope, tx: Executor = this.db) {
    const [saleWhere, returnWhere]: [SQL, SQL] =
      'sessionId' in scope
        ? [
            sql`s.cash_session_id = ${scope.sessionId}`,
            sql`r.cash_session_id = ${scope.sessionId}`,
          ]
        : [
            sql`s.pharmacy_id = ${scope.pharmacyId} and s.source = 'app'
                and s.sold_at >= pharmacy_day_start(${scope.pharmacyId}, ${scope.day}::date)
                and s.sold_at < pharmacy_day_start(${scope.pharmacyId}, ${scope.day}::date + 1)`,
            sql`s.pharmacy_id = ${scope.pharmacyId}
                and r.created_at >= pharmacy_day_start(${scope.pharmacyId}, ${scope.day}::date)
                and r.created_at < pharmacy_day_start(${scope.pharmacyId}, ${scope.day}::date + 1)`,
          ];
    const [totals, payments, refunds] = await Promise.all([
      tx.execute(sql`
        select
          (select count(*) from sales s where ${saleWhere} and s.voided_at is null) as sales,
          (select coalesce(sum(s.total + coalesce(s.discount, 0)), 0) from sales s where ${saleWhere} and s.voided_at is null) as gross,
          (select coalesce(sum(s.discount), 0) from sales s where ${saleWhere} and s.voided_at is null) as discount,
          (select coalesce(sum(s.tax_total), 0) from sales s where ${saleWhere} and s.voided_at is null) as tax,
          (select coalesce(sum(s.total), 0) from sales s where ${saleWhere} and s.voided_at is null) as total,
          (select count(*) from sales s where ${saleWhere} and s.voided_at is not null) as voided,
          (select count(*) from sale_returns r join sales s on s.id = r.sale_id where ${returnWhere}) as returns,
          (select coalesce(sum(r.refund_amount), 0) from sale_returns r join sales s on s.id = r.sale_id where ${returnWhere}) as refunded`),
      tx.execute(sql`
        select p.method, sum(p.amount) as amount
        from payments p join sales s on s.id = p.sale_id
        where ${saleWhere} and s.voided_at is null
        group by p.method order by p.method`),
      tx.execute(sql`
        select r.refund_method as method, sum(r.refund_amount) as amount
        from sale_returns r join sales s on s.id = r.sale_id
        where ${returnWhere}
        group by r.refund_method order by r.refund_method`),
    ]);
    const t = totals.rows[0];
    return {
      sales: {
        count: n(t.sales),
        gross: n(t.gross),
        discount: n(t.discount),
        tax: n(t.tax),
        total: n(t.total),
        voided: n(t.voided),
      },
      returns: { count: n(t.returns), amount: n(t.refunded) },
      payments: byMethod(payments.rows),
      refunds: byMethod(refunds.rows),
    };
  }
}
