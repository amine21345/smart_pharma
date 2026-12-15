import { Injectable, NotFoundException } from '@nestjs/common';
import { ForecastingService } from '../forecasting/forecasting.service.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import { ReplenishmentRepository } from './replenishment.repository.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { medicineKey } from '../transfers/transfers.service.js';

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

/** Whole packs, and at least the minimum order (itself rounded up to whole packs). Nothing needed stays 0. */
export function roundToPack(quantity: number, packSize = 1, minOrderQuantity = 1) {
  if (quantity <= 0) return 0;
  return Math.ceil(Math.max(quantity, minOrderQuantity) / packSize) * packSize;
}

/** Received orders a supplier needs before its measured median replaces the promised lead time. */
export const MIN_MEASURED_ORDERS = 3;

/** The supplier's measured median (≥ 3 received orders), else its promise, else the medicine's own lead time. */
export function chooseLeadTime(
  stats: { ordersReceived: number; medianLeadDays: number | null } | undefined,
  promisedDays: number | undefined,
  medicineDays: number,
) {
  if (stats && stats.ordersReceived >= MIN_MEASURED_ORDERS && stats.medianLeadDays !== null) {
    return { days: Math.max(1, Math.ceil(stats.medianLeadDays)), source: 'measured' as const };
  }
  if (promisedDays !== undefined) return { days: promisedDays, source: 'promised' as const };
  return { days: medicineDays, source: 'medicine' as const };
}

/**
 * Cheapest supplier whose delivery (today + lead time) lands by the predicted stockout day; any of them when
 * there's no stockout. None in time -> the fastest. Ties: faster, then by name.
 */
export function pickSupplier<T extends { supplierName: string; unitPrice: number; leadTimeDays: number }>(
  options: T[],
  stockoutDays: number | null,
): T | null {
  const inTime = options.filter((o) => stockoutDays === null || o.leadTimeDays <= stockoutDays);
  const [best] = inTime.length
    ? [...inTime].sort(
        (a, b) => a.unitPrice - b.unitPrice || a.leadTimeDays - b.leadTimeDays || a.supplierName.localeCompare(b.supplierName),
      )
    : [...options].sort(
        (a, b) => a.leadTimeDays - b.leadTimeDays || a.unitPrice - b.unitPrice || a.supplierName.localeCompare(b.supplierName),
      );
  return best ?? null;
}

/** The same medicine in a sibling pharmacy of the org, as replenishment sees it there. */
export type TransferSource = {
  key: string;
  pharmacyId: string;
  pharmacyName: string;
  medicineId: string;
  stockNow: number;
  promised: number; // already requested from it, not shipped yet
  targetStock: number; // its own lead demand + safety stock
  hasForecast: boolean;
  unitsAtRisk: number; // its units likely to expire before they sell
};
export type TransferSuggestion = NonNullable<ReturnType<typeof pickTransfer>>;

/**
 * Phase 15: "transfer from B" before ordering. B can spare its surplus (stock above its own target) or, if larger,
 * the units it will likely see expire, never more than it holds once promised transfers are out. Only siblings
 * with a forecast count: without one, their target is unknown. Picks the one that can spare the most (ties: name),
 * for at most `needed` units. Null when nobody can spare a unit.
 */
export function pickTransfer(needed: number, sources: TransferSource[]) {
  const options = sources
    .filter((s) => s.hasForecast)
    .map((s) => {
      const free = round2(s.stockNow - s.promised);
      const surplus = Math.max(0, Math.floor(round2(free - s.targetStock)));
      const atRisk = Math.floor(s.unitsAtRisk);
      return { s, surplus, available: Math.max(0, Math.min(Math.floor(free), Math.max(surplus, atRisk))) };
    })
    .filter((o) => o.available > 0)
    .sort((a, b) => b.available - a.available || a.s.pharmacyName.localeCompare(b.s.pharmacyName));
  const best = options[0];
  if (!best || needed <= 0) return null;
  return {
    fromPharmacyId: best.s.pharmacyId,
    fromPharmacyName: best.s.pharmacyName,
    fromMedicineId: best.s.medicineId,
    quantity: Math.min(best.available, Math.ceil(needed)),
    available: best.available,
    reason: best.available > best.surplus ? ('expiry_risk' as const) : ('surplus' as const),
    surplus: best.surplus,
    unitsAtRisk: best.s.unitsAtRisk,
    theirStock: best.s.stockNow,
    theirTarget: best.s.targetStock,
  };
}

/**
 * The plan's formula, minus what is already on order. No forecast -> lead demand and auto safety stock are 0.
 * Auto safety stock = 0.5 × 7-day forecast, or with `high` (the forecasts' p90, when the pharmacy opted in)
 * high − point over the lead time.
 * Then (phase 13): capped at what the forecast sells within `shelfLifeDays`, and rounded up to the supplier's
 * pack size and minimum order. Rounding wins over the cap: an order can't be smaller than one pack or the MOQ.
 */
export function suggest(i: {
  forecast: Demand | null;
  high?: Demand | null;
  leadTimeDays: number;
  safetyOverride: number | null;
  usableStock: number;
  onOrder: number;
  shelfLifeDays?: number | null;
  packSize?: number;
  minOrderQuantity?: number;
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
  // round2 first so float noise (10.000000001) doesn't order an extra unit
  const neededQuantity = Math.max(0, Math.ceil(round2(targetStock - i.usableStock - i.onOrder)));
  const shelfLifeCap =
    i.forecast && i.shelfLifeDays ? Math.floor(round2(cumulativeDemand(i.forecast, i.shelfLifeDays))) : null;
  const packSize = i.packSize ?? 1;
  const minOrderQuantity = i.minOrderQuantity ?? 1;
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
    neededQuantity, // the formula before cap and rounding
    shelfLifeCap, // null = no forecast, so no cap
    packSize,
    minOrderQuantity,
    suggestedQuantity: roundToPack(
      shelfLifeCap === null ? neededQuantity : Math.min(neededQuantity, shelfLifeCap),
      packSize,
      minOrderQuantity,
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

  /**
   * Every live medicine with all the inputs behind its suggestion. Reads saved forecasts only.
   * Phase 15: in an organization, a sibling's spare stock is suggested as a transfer before ordering.
   */
  async list(pharmacyId: string) {
    const pharmacy = await this.pharmacies.get(pharmacyId);
    if (!pharmacy.organizationId) return this.compute(pharmacyId, null);
    const siblings = await this.replenishment.siblings(pharmacy.organizationId, pharmacyId);
    // ponytail: recomputes every sibling's suggestions on each list; fine for a handful of locations
    const sources = (
      await Promise.all(
        siblings.map(async (s) => {
          const [rows, promised] = await Promise.all([this.compute(s.id, null), this.replenishment.transfersPromised(s.id)]);
          const out = new Map(promised.map((p) => [p.medicineId, p.units]));
          return rows.map(
            (r): TransferSource => ({
              key: r.medicineKey,
              pharmacyId: s.id,
              pharmacyName: s.name,
              medicineId: r.medicineId,
              stockNow: r.stockNow,
              promised: out.get(r.medicineId) ?? 0,
              targetStock: r.targetStock,
              hasForecast: !!r.forecast,
              unitsAtRisk: round2(r.expiryRisk.reduce((sum, e) => sum + e.unitsAtRisk, 0)),
            }),
          );
        }),
      )
    ).flat();
    return this.compute(pharmacyId, (key, needed) => pickTransfer(needed, sources.filter((s) => s.key === key)));
  }

  private async compute(pharmacyId: string, transferFor: ((key: string, needed: number) => TransferSuggestion | null) | null) {
    const pharmacy = await this.pharmacies.get(pharmacyId);
    const [meds, batchRows, forecastRows, orders, today, products, stats, incoming] =
      await Promise.all([
        this.replenishment.medicines(pharmacyId),
        this.replenishment.batches(pharmacyId),
        this.replenishment.latestForecasts(pharmacyId),
        this.replenishment.onOrder(pharmacyId),
        this.pharmacies.today(pharmacyId),
        this.purchaseOrders.activeProducts(pharmacyId),
        this.purchaseOrders.supplierStats(pharmacyId),
        pharmacy.organizationId ? this.replenishment.transfersIn(pharmacyId) : [],
      ]);
    const onOrder = new Map(orders.map((o) => [o.medicineId, o.units]));
    const inTransfer = new Map(incoming.map((o) => [o.medicineId, o.units]));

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
      const ordered = round2(onOrder.get(m.id) ?? 0);
      const incomingTransfers = round2(inTransfer.get(m.id) ?? 0); // counts like an order already placed
      const flags = demand
        ? simulate(stock, demand, today)
        : { stockout: null, expiryRisk: [] };
      // The whole calculation for one lead time and one supplier's pack size / MOQ (+ a suggested transfer).
      const calc = (leadTimeDays: number, packSize?: number, minOrderQuantity?: number, transferUnits = 0) => {
        const usableStock = sum(stock.filter((b) => daysBetween(today, b.expiryDate) > leadTimeDays));
        return {
          usableStock,
          ...suggest({
            forecast: demand,
            high: highDemand,
            leadTimeDays,
            safetyOverride: m.safetyStock,
            usableStock,
            onOrder: ordered + incomingTransfers + transferUnits,
            shelfLifeDays: m.shelfLifeDays,
            packSize,
            minOrderQuantity,
          }),
        };
      };

      const options = products
        .filter((p) => p.medicineId === m.id)
        .map((p) => {
          const s = stats.get(p.supplierId);
          const lead = chooseLeadTime(s, p.leadTimeDays, m.leadTimeDays);
          return {
            supplierId: p.supplierId,
            supplierName: p.supplierName,
            unitPrice: p.unitPrice,
            leadTimeDays: lead.days,
            leadTimeSource: lead.source,
            promisedLeadTimeDays: p.leadTimeDays,
            ordersReceived: s?.ordersReceived ?? 0,
            medianLeadDays: s?.medianLeadDays ?? null,
            onTimeRate: s?.onTimeRate ?? null,
            packSize: p.packSize,
            minOrderQuantity: p.minOrderQuantity,
            arrivesBeforeStockout: !flags.stockout || lead.days <= flags.stockout.days,
            suggestedQuantity: calc(lead.days, p.packSize, p.minOrderQuantity).suggestedQuantity,
          };
        })
        .sort((a, b) => a.unitPrice - b.unitPrice || a.supplierName.localeCompare(b.supplierName));
      // No catalog entry -> phase 9 behaviour: the medicine's lead time, no pack/MOQ rounding.
      const chosen = pickSupplier(options, flags.stockout?.days ?? null);
      const leadTimeDays = chosen?.leadTimeDays ?? m.leadTimeDays;
      const medicineKeyValue = medicineKey(m);
      const withoutTransfer = calc(leadTimeDays, chosen?.packSize, chosen?.minOrderQuantity);
      // Phase 15: transfer from a sibling first; the order covers only what's left
      const transfer =
        transferFor && withoutTransfer.neededQuantity > 0 ? transferFor(medicineKeyValue, withoutTransfer.neededQuantity) : null;
      const main = transfer ? calc(leadTimeDays, chosen?.packSize, chosen?.minOrderQuantity, transfer.quantity) : withoutTransfer;

      return {
        medicineId: m.id,
        medicineName: m.name,
        medicineKey: medicineKeyValue,
        atcCode: m.atcCode,
        stockNow: sum(stock),
        onOrder: ordered,
        incomingTransfers,
        transfer: transfer && { ...transfer, orderWithoutTransfer: withoutTransfer.suggestedQuantity },
        leadTimeDays,
        leadTimeSource: chosen?.leadTimeSource ?? ('medicine' as const),
        supplierId: chosen?.supplierId ?? null,
        suppliers: options,
        shelfLifeDays: m.shelfLifeDays,
        forecast,
        ...main,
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
