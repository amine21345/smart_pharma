import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, lte, type SQL, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { anomalies, medicines, users } from '../db/schema.js';

export type NewAnomaly = typeof anomalies.$inferInsert;
export type AnomalyFilters = {
  status?: 'open' | 'checked' | 'dismissed';
  medicineId?: string;
  from?: string; // YYYY-MM-DD, inclusive
  to?: string;
};

// Plain SQL; the arithmetic (median, MAD, thresholds) is in anomalies.service.ts.
// Days are the pharmacy's own (pharmacies.timezone). Today is never judged: it isn't over yet.
const tz = (p: string) => sql`(select timezone from pharmacies where id = ${p})`;
const today = (p: string) => sql`pharmacy_today(${p})`;
const n = (v: unknown) => Number(v ?? 0);

@Injectable()
export class AnomaliesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Units sold per medicine per day, zeros included, from (today − days − window) to yesterday.
   * Voided sales excluded; imported history counts (it is sales too). `firstSale` = first day ever sold.
   */
  async dailySales(p: string, days: number, window: number, tx: Executor = this.db) {
    const from = sql`${today(p)} - ${days + window}::int`;
    const { rows } = await tx.execute(sql`
      with daily as (
        select i.medicine_id, (s.sold_at at time zone ${tz(p)})::date as day, sum(i.quantity) as units
        from sale_items i join sales s on s.id = i.sale_id
        where s.pharmacy_id = ${p} and s.voided_at is null
          and s.sold_at >= pharmacy_day_start(${p}, ${from}) and s.sold_at < pharmacy_day_start(${p}, ${today(p)})
        group by 1, 2),
      meds as (
        select m.id, m.name, (
          select min(s.sold_at at time zone ${tz(p)})::date from sale_items i join sales s on s.id = i.sale_id
          where i.medicine_id = m.id and s.voided_at is null) as first_sale
        from medicines m
        where m.pharmacy_id = ${p} and m.deleted_at is null and exists (select 1 from daily where medicine_id = m.id))
      select m.id, m.name, to_char(m.first_sale, 'YYYY-MM-DD') as first_sale, to_char(d.day, 'YYYY-MM-DD') as day,
             coalesce(daily.units, 0) as units
      from meds m
      cross join generate_series((${from})::timestamp, (${today(p)} - 1)::timestamp, interval '1 day') as d(day)
      left join daily on daily.medicine_id = m.id and daily.day = d.day::date
      order by m.id, d.day`);
    return rows.map((r) => ({
      medicineId: r.id as string,
      name: r.name as string,
      firstSale: r.first_sale as string,
      day: r.day as string,
      units: n(r.units),
    }));
  }

  /**
   * Matured forecasts (window ended before today, within the last `days`) with a p10–p90 range, whose
   * actual units fell outside it. Regenerated forecasts for the same window count once (the latest).
   */
  async forecastMisses(p: string, days: number, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      with latest as (
        select distinct on (f.medicine_id, f.horizon_days, f.history_end_date)
          f.medicine_id, m.name, f.horizon_days, f.history_end_date, f.predicted_units, f.low_units, f.high_units
        from forecasts f join medicines m on m.id = f.medicine_id
        where m.pharmacy_id = ${p} and m.deleted_at is null and f.low_units is not null
          and f.history_end_date + f.horizon_days < ${today(p)}
          and f.history_end_date + f.horizon_days >= ${today(p)} - ${days}::int
        order by f.medicine_id, f.horizon_days, f.history_end_date, f.generated_at desc),
      scored as (
        select l.*, coalesce((
          select sum(i.quantity) from sale_items i join sales s on s.id = i.sale_id
          where i.medicine_id = l.medicine_id and s.pharmacy_id = ${p} and s.voided_at is null
            and s.sold_at >= pharmacy_day_start(${p}, l.history_end_date + 1)
            and s.sold_at < pharmacy_day_start(${p}, l.history_end_date + l.horizon_days + 1)
        ), 0) as actual
        from latest l)
      select medicine_id, name, horizon_days, to_char(history_end_date + horizon_days, 'YYYY-MM-DD') as day,
             predicted_units, low_units, high_units, actual
      from scored where actual < low_units or actual > high_units`);
    return rows.map((r) => ({
      medicineId: r.medicine_id as string,
      name: r.name as string,
      horizon: n(r.horizon_days),
      day: r.day as string,
      predicted: n(r.predicted_units),
      low: n(r.low_units),
      high: n(r.high_units),
      actual: n(r.actual),
    }));
  }

  /**
   * Units lost (negative adjust/expire movements) per medicine per day over the last `historyDays`
   * days; `recent` = within the last `days` (the ones to judge).
   */
  async dailyLosses(p: string, historyDays: number, days: number, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      with loss as (
        select m.id, m.name, (mv.created_at at time zone ${tz(p)})::date as d,
               sum(-mv.quantity) as units, count(*) as movements
        from stock_movements mv
        join batches b on b.id = mv.batch_id
        join medicines m on m.id = b.medicine_id
        where m.pharmacy_id = ${p} and m.deleted_at is null and mv.type in ('adjust', 'expire') and mv.quantity < 0
          and mv.created_at >= pharmacy_day_start(${p}, ${today(p)} - ${historyDays}::int)
          and mv.created_at < pharmacy_day_start(${p}, ${today(p)})
        group by m.id, m.name, 3)
      select id, name, to_char(d, 'YYYY-MM-DD') as day, d >= ${today(p)} - ${days}::int as recent, units, movements
      from loss order by d`);
    return rows.map((r) => ({
      medicineId: r.id as string,
      name: r.name as string,
      day: r.day as string,
      recent: r.recent as boolean,
      units: n(r.units),
      movements: n(r.movements),
    }));
  }

  /**
   * Manual negative adjustments (not from an approved count) per day for the whole pharmacy, zeros
   * included, from the later of (today − days) and the pharmacy's first day, to yesterday.
   */
  async dailyAdjustmentCounts(p: string, days: number, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      with daily as (
        select (mv.created_at at time zone ${tz(p)})::date as day, count(*) as movements
        from stock_movements mv
        join batches b on b.id = mv.batch_id
        join medicines m on m.id = b.medicine_id
        where m.pharmacy_id = ${p} and mv.type = 'adjust' and mv.quantity < 0 and mv.stock_count_id is null
          and mv.created_at >= pharmacy_day_start(${p}, ${today(p)} - ${days}::int)
        group by 1)
      select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(daily.movements, 0) as movements
      from generate_series(
        greatest(${today(p)} - ${days}::int, (select (created_at at time zone ${tz(p)})::date from pharmacies where id = ${p}))::timestamp,
        (${today(p)} - 1)::timestamp, interval '1 day') as d(day)
      left join daily on daily.day = d.day::date
      order by d.day`);
    return rows.map((r) => ({ day: r.day as string, movements: n(r.movements) }));
  }

  /** Batches whose quantity differs from the sum of their movements. Day = the batch's last movement. */
  async stockMismatches(p: string, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      select m.id, m.name, b.batch_number, b.quantity, round(coalesce(mv.total, 0), 2) as ledger,
             to_char((coalesce(mv.last_at, b.received_at) at time zone ${tz(p)})::date, 'YYYY-MM-DD') as day
      from batches b
      join medicines m on m.id = b.medicine_id
      left join lateral (
        select sum(quantity) as total, max(created_at) as last_at from stock_movements where batch_id = b.id
      ) mv on true
      where m.pharmacy_id = ${p} and m.deleted_at is null and b.quantity <> round(coalesce(mv.total, 0), 2)
      order by m.id, b.batch_number`);
    return rows.map((r) => ({
      medicineId: r.id as string,
      name: r.name as string,
      batchNumber: r.batch_number as string,
      quantity: n(r.quantity),
      ledger: n(r.ledger),
      day: r.day as string,
    }));
  }

  /** Already-flagged (medicine, day, type) rows are left as they are: a resolved flag never reopens. */
  async insertMany(rows: NewAnomaly[], tx: Executor = this.db) {
    if (!rows.length) return 0;
    const inserted = await tx
      .insert(anomalies)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: anomalies.id });
    return inserted.length;
  }

  list(pharmacyId: string, f: AnomalyFilters, limit: number, tx: Executor = this.db) {
    const conditions: (SQL | undefined)[] = [
      eq(anomalies.pharmacyId, pharmacyId),
      f.status ? eq(anomalies.status, f.status) : undefined,
      f.medicineId ? eq(anomalies.medicineId, f.medicineId) : undefined,
      f.from ? gte(anomalies.date, f.from) : undefined,
      f.to ? lte(anomalies.date, f.to) : undefined,
    ];
    return tx
      .select({
        id: anomalies.id,
        medicineId: anomalies.medicineId,
        medicineName: medicines.name,
        date: anomalies.date,
        type: anomalies.type,
        score: anomalies.score,
        details: anomalies.details,
        status: anomalies.status,
        note: anomalies.note,
        checkedByName: users.fullName,
        checkedAt: anomalies.checkedAt,
        createdAt: anomalies.createdAt,
      })
      .from(anomalies)
      .leftJoin(medicines, eq(medicines.id, anomalies.medicineId))
      .leftJoin(users, eq(users.id, anomalies.checkedBy))
      .where(and(...conditions))
      .orderBy(desc(anomalies.date), sql`abs(${anomalies.score}) desc`)
      .limit(limit);
  }

  async lock(pharmacyId: string, id: string, tx: Executor) {
    const [row] = await tx
      .select()
      .from(anomalies)
      .where(and(eq(anomalies.id, id), eq(anomalies.pharmacyId, pharmacyId)))
      .for('update');
    return row as typeof anomalies.$inferSelect | undefined;
  }

  async resolve(
    id: string,
    data: Pick<NewAnomaly, 'status' | 'note' | 'checkedBy'>,
    tx: Executor,
  ) {
    const [row] = await tx
      .update(anomalies)
      .set({ ...data, checkedAt: new Date() })
      .where(eq(anomalies.id, id))
      .returning();
    return row;
  }
}
