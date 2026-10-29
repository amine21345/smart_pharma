import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, max } from 'drizzle-orm';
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
}
