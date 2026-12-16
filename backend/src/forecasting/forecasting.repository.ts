import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, max, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { forecasts, medicines } from '../db/schema.js';

export type ForecastRow = typeof forecasts.$inferSelect;
export type NewForecastRow = typeof forecasts.$inferInsert;

@Injectable()
export class ForecastingRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async medicineExists(pharmacyId: string, medicineId: string, tx: Executor = this.db) {
    const row = await tx.query.medicines.findFirst({
      columns: { id: true },
      where: and(
        eq(medicines.id, medicineId),
        eq(medicines.pharmacyId, pharmacyId),
        isNull(medicines.deletedAt),
      ),
    });
    return !!row;
  }

  /** Rows of the most recent generate (all share its generatedAt), by horizon. */
  latest(medicineId: string, tx: Executor = this.db): Promise<ForecastRow[]> {
    const newest = tx
      .select({ at: max(forecasts.generatedAt) })
      .from(forecasts)
      .where(eq(forecasts.medicineId, medicineId));
    return tx
      .select()
      .from(forecasts)
      .where(and(eq(forecasts.medicineId, medicineId), eq(forecasts.generatedAt, newest)))
      .orderBy(asc(forecasts.horizonDays));
  }

  async insertMany(rows: NewForecastRow[], tx: Executor = this.db) {
    if (rows.length) await tx.insert(forecasts).values(rows);
  }

  /**
   * Forecasts whose window (history end + 1 .. + horizon) ended in the last `days` days, against the
   * units really sold in that window. Regenerated forecasts for the same window count once (the latest).
   */
  async liveAccuracy(pharmacyId: string, days: number, tx: Executor = this.db) {
    const { rows } = await tx.execute(sql`
      with latest as (
        select distinct on (f.medicine_id, f.horizon_days, f.history_end_date)
          f.medicine_id, f.horizon_days, f.history_end_date, f.predicted_units, f.low_units, f.high_units
        from forecasts f join medicines m on m.id = f.medicine_id
        where m.pharmacy_id = ${pharmacyId}
          and f.history_end_date + f.horizon_days < pharmacy_today(${pharmacyId})
          and f.history_end_date + f.horizon_days >= pharmacy_today(${pharmacyId}) - ${days}::int
        order by f.medicine_id, f.horizon_days, f.history_end_date, f.generated_at desc),
      scored as (
        select l.*, coalesce((
          select sum(i.quantity) from sale_items i join sales s on s.id = i.sale_id
          where i.medicine_id = l.medicine_id and s.pharmacy_id = ${pharmacyId} and s.voided_at is null
            and s.sold_at >= pharmacy_day_start(${pharmacyId}, l.history_end_date + 1)
            and s.sold_at < pharmacy_day_start(${pharmacyId}, l.history_end_date + l.horizon_days + 1)
        ), 0) as actual
        from latest l)
      select horizon_days as horizon,
        count(*) as forecasts,
        count(distinct medicine_id) as medicines,
        sum(abs(actual - predicted_units)) / nullif(sum(actual), 0) as wape,
        avg(case when low_units is null then null when actual between low_units and high_units then 1 else 0 end) as coverage
      from scored group by horizon_days order by horizon_days`);
    const num = (v: unknown) => (v === null ? null : Number(v));
    return rows.map((r) => ({
      horizon: Number(r.horizon),
      forecasts: Number(r.forecasts),
      medicines: Number(r.medicines),
      wape: num(r.wape), // null when nothing was sold in any window
      coverage: num(r.coverage), // share of actuals inside low–high; null if no forecast had a range
    }));
  }
}
