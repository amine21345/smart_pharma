import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import {
  batches,
  batchIsUsable as usable,
  forecasts,
  medicines,
  purchaseOrderItems,
  purchaseOrders,
} from '../db/schema.js';

// Read-only aggregates over other features' tables, like DashboardRepository.
@Injectable()
export class ReplenishmentRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  medicines(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({
        id: medicines.id,
        name: medicines.name,
        atcCode: medicines.atcCode,
        leadTimeDays: medicines.leadTimeDays,
        safetyStock: medicines.safetyStock,
        shelfLifeDays: medicines.shelfLifeDays,
        reorderDismissedAt: medicines.reorderDismissedAt,
      })
      .from(medicines)
      .where(and(eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)))
      .orderBy(asc(medicines.name));
  }

  /** Usable batches with stock. */
  batches(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({
        medicineId: batches.medicineId,
        id: batches.id,
        batchNumber: batches.batchNumber,
        expiryDate: batches.expiryDate,
        quantity: batches.quantity,
      })
      .from(batches)
      .innerJoin(medicines, eq(medicines.id, batches.medicineId))
      .where(and(eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt), gt(batches.quantity, 0), usable));
  }

  /** Rows of each medicine's most recent generate. */
  latestForecasts(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({
        medicineId: forecasts.medicineId,
        horizonDays: forecasts.horizonDays,
        predictedUnits: forecasts.predictedUnits,
        highUnits: forecasts.highUnits,
        method: forecasts.method,
        historyEndDate: forecasts.historyEndDate,
        generatedAt: forecasts.generatedAt,
      })
      .from(forecasts)
      .innerJoin(medicines, eq(medicines.id, forecasts.medicineId))
      .where(
        and(
          eq(medicines.pharmacyId, pharmacyId),
          isNull(medicines.deletedAt),
          sql`${forecasts.generatedAt} = (select max(f2.generated_at) from ${forecasts} f2 where f2.medicine_id = ${forecasts.medicineId})`,
        ),
      );
  }

  /** Units on draft + sent purchase orders, per medicine. */
  onOrder(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({
        medicineId: purchaseOrderItems.medicineId,
        units: sql<number>`sum(${purchaseOrderItems.quantity})`.mapWith(Number),
      })
      .from(purchaseOrderItems)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId))
      .where(and(eq(purchaseOrders.pharmacyId, pharmacyId), inArray(purchaseOrders.status, ['draft', 'sent'])))
      .groupBy(purchaseOrderItems.medicineId);
  }

  /** Returns undefined when the medicine isn't a live one of the pharmacy. */
  async setDismissed(pharmacyId: string, medicineId: string, at: Date | null, tx: Executor = this.db) {
    const [row] = await tx
      .update(medicines)
      .set({ reorderDismissedAt: at })
      .where(and(eq(medicines.id, medicineId), eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)))
      .returning({ id: medicines.id });
    return row;
  }
}
