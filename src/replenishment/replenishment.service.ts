import { Injectable, NotFoundException } from '@nestjs/common';
import { ForecastingService } from '../forecasting/forecasting.service.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import { ReplenishmentRepository } from './replenishment.repository.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';

const DAY = 86_400_000;
const STOCKOUT_HORIZON = 30;
const MAX_SIMULATED_DAYS = 365; // ponytail: expiry risk isn't checked for batches expiring later than this
const EPS = 0.005; // below half a hundredth (numeric(10,2)) counts as nothing left

const round2 = (n: number) => Math.round(n * 100) / 100;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** Cumulative forecast units (7/14/30-day horizons). */
export type Demand = { units7: number; units14: number; units30: number };
export type StockBatch = {
  id: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
};

/** Forecast units over the first `days` days: linear between the horizons, units30 × days/30 beyond. */
export function cumulativeDemand(f: Demand, days: number): number {
  if (days <= 0) return 0;
  if (days <= 7) return (f.units7 * days) / 7;
  if (days <= 14) return f.units7 + ((f.units14 - f.units7) * (days - 7)) / 7;
  if (days <= 30)
    return f.units14 + ((f.units30 - f.units14) * (days - 14)) / 16;
  return (f.units30 * days) / 30;
}

/**
 * The plan's formula, minus what is already on order. No forecast -> lead demand and auto safety stock are 0.
 * Auto safety stock = 0.5 × 7-day forecast, or with `high` (the forecasts' p90, when the pharmacy opted in)
 * high − point over the lead time.
 */
export function suggest(i: {
  forecast: Demand | null;
  high?: Demand | null;
  leadTimeDays: number;
  safetyOverride: number | null;
  usableStock: number;
  onOrder: number;
}) {
  const leadDemand = i.forecast
    ? cumulativeDemand(i.forecast, i.leadTimeDays)
    : 0;
  const fromRange = !!(i.forecast && i.high);
  const autoSafety = !i.forecast
    ? 0
    : i.high
      ? Math.max(0, cumulativeDemand(i.high, i.leadTimeDays) - leadDemand)
      : 0.5 * i.forecast.units7;
  const safetyStock = i.safetyOverride ?? autoSafety;
  const targetStock = leadDemand + safetyStock;
  return {
    leadDemand: round2(leadDemand),
    safetyStock: round2(safetyStock),
    safetyStockSource:
      i.safetyOverride !== null
        ? ('override' as const)
        : fromRange
          ? ('range' as const)
          : ('auto' as const),
    targetStock: round2(targetStock),
    // round2 first so float noise (10.000000001) doesn't order an extra unit
    suggestedQuantity: Math.max(
      0,
      Math.ceil(round2(targetStock - i.usableStock - i.onOrder)),
    ),
  };
}

/**
 * Day by day from today (day 1): each day's forecast demand comes out of the batch that expires
 * first (FEFO), and a batch is thrown away after its expiry day.
 * stockout = first day ending with no usable stock left (within 30 days).
 * expiryRisk = batches with units left after their expiry day.
 */
export function simulate(batches: StockBatch[], f: Demand, today: string) {
  const stock = batches
    .map((b) => ({
      ...b,
      left: b.quantity,
      lastDay: daysBetween(today, b.expiryDate) + 1,
    }))
    .filter((b) => b.left > 0 && b.lastDay >= 1)
    .sort((a, b) => a.lastDay - b.lastDay);
  const horizon = Math.min(
    MAX_SIMULATED_DAYS,
    Math.max(STOCKOUT_HORIZON, ...stock.map((b) => b.lastDay)),
  );
  let stockout: { date: string; days: number } | null = null;
  const expiryRisk: (StockBatch & { unitsAtRisk: number })[] = [];

  for (let day = 1; day <= horizon; day++) {
    let need = Math.max(
      0,
      cumulativeDemand(f, day) - cumulativeDemand(f, day - 1),
    );
    for (const b of stock) {
      if (need <= 0) break;
      if (b.lastDay < day || b.left <= 0) continue;
      const take = Math.min(b.left, need);
      b.left -= take;
      need -= take;
    }
    for (const b of stock) {
      if (b.lastDay === day && b.left > EPS) {
        expiryRisk.push({
          id: b.id,
          batchNumber: b.batchNumber,
          expiryDate: b.expiryDate,
          quantity: b.quantity,
          unitsAtRisk: round2(b.left),
        });
      }
    }
    if (
      !stockout &&
      day <= STOCKOUT_HORIZON &&
      stock.every((b) => b.lastDay <= day || b.left <= EPS)
    ) {
      stockout = {
        date: isoDate(Date.parse(today) + (day - 1) * DAY),
        days: day - 1,
      };
    }
  }
  return {
    stockout,
    expiryRisk: expiryRisk.map(({ id, ...r }) => ({ batchId: id, ...r })),
  };
}

@Injectable()
export class ReplenishmentService {
  constructor(
    private readonly replenishment: ReplenishmentRepository,
    private readonly forecasting: ForecastingService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly pharmacies: PharmaciesService,
  ) {}

  /** Every live medicine with all the inputs behind its suggestion. Reads saved forecasts only. */
  async list(pharmacyId: string) {
    const [meds, batchRows, forecastRows, orders, today, pharmacy] =
      await Promise.all([
        this.replenishment.medicines(pharmacyId),
        this.replenishment.batches(pharmacyId),
        this.replenishment.latestForecasts(pharmacyId),
        this.replenishment.onOrder(pharmacyId),
        this.pharmacies.today(pharmacyId),
        this.pharmacies.get(pharmacyId),
      ]);
    const onOrder = new Map(orders.map((o) => [o.medicineId, o.units]));

    const items = meds.map((m) => {
      const rows = forecastRows.filter((r) => r.medicineId === m.id);
      const units = (h: number) =>
        rows.find((r) => r.horizonDays === h)?.predictedUnits;
      const [u7, u14, u30] = [units(7), units(14), units(30)];
      const demand =
        u7 !== undefined && u14 !== undefined && u30 !== undefined
          ? { units7: u7, units14: u14, units30: u30 }
          : null;
      const high = (h: number) =>
        rows.find((r) => r.horizonDays === h)?.highUnits ?? undefined;
      const [h7, h14, h30] = [high(7), high(14), high(30)];
      const highDemand =
        pharmacy.safetyStockFromRange &&
        h7 !== undefined &&
        h14 !== undefined &&
        h30 !== undefined
          ? { units7: h7, units14: h14, units30: h30 }
          : null;
      const forecast = demand && {
        generatedAt: rows[0].generatedAt,
        historyEnd: rows[0].historyEndDate,
        method: rows.some((r) => r.method === 'model')
          ? ('model' as const)
          : ('baseline' as const),
        ...demand,
      };

      const stock = batchRows.filter((b) => b.medicineId === m.id);
      const sum = (bs: typeof stock) =>
        round2(bs.reduce((s, b) => s + b.quantity, 0));
      const usableStock = sum(
        stock.filter((b) => daysBetween(today, b.expiryDate) > m.leadTimeDays),
      );
      const ordered = round2(onOrder.get(m.id) ?? 0);
      const flags = demand
        ? simulate(stock, demand, today)
        : { stockout: null, expiryRisk: [] };

      return {
        medicineId: m.id,
        medicineName: m.name,
        atcCode: m.atcCode,
        stockNow: sum(stock),
        usableStock,
        onOrder: ordered,
        leadTimeDays: m.leadTimeDays,
        forecast,
        ...suggest({
          forecast: demand,
          high: highDemand,
          leadTimeDays: m.leadTimeDays,
          safetyOverride: m.safetyStock,
          usableStock,
          onOrder: ordered,
        }),
        ...flags,
        dismissed:
          !!m.reorderDismissedAt &&
          (!forecast || m.reorderDismissedAt > forecast.generatedAt),
      };
    });

    return items.sort(
      (a, b) =>
        (a.stockout?.days ?? Infinity) - (b.stockout?.days ?? Infinity) ||
        b.suggestedQuantity - a.suggestedQuantity ||
        a.medicineName.localeCompare(b.medicineName),
    );
  }

  /** Regenerates every medicine's forecast through ml-service. */
  async refreshForecasts(pharmacyId: string) {
    let refreshed = 0;
    let failed = 0;
    // ponytail: sequential, ≤ 5 s per medicine when ml-service hangs; fine for a pharmacy's few dozen medicines
    for (const m of await this.replenishment.medicines(pharmacyId)) {
      const { error } = await this.forecasting.regenerate(pharmacyId, m.id);
      if (error) failed++;
      else refreshed++;
    }
    return { refreshed, failed };
  }

  async dismiss(pharmacyId: string, medicineId: string) {
    await this.setDismissed(pharmacyId, medicineId, new Date());
  }

  async restore(pharmacyId: string, medicineId: string) {
    await this.setDismissed(pharmacyId, medicineId, null);
  }

  accept(
    pharmacyId: string,
    supplierId: string | undefined,
    items: { medicineId: string; quantity: number }[],
    userId: string,
  ) {
    return this.purchaseOrders.addToDraft(
      pharmacyId,
      supplierId,
      items,
      userId,
    );
  }

  private async setDismissed(
    pharmacyId: string,
    medicineId: string,
    at: Date | null,
  ) {
    if (!(await this.replenishment.setDismissed(pharmacyId, medicineId, at))) {
      throw new NotFoundException('Medicine not found');
    }
  }
}
