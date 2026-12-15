import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Transactions } from '../db/db.module.js';
import {
  type AnomalyFilters,
  AnomaliesRepository,
  type NewAnomaly,
} from './anomalies.repository.js';

// Rules from plans/phase-12-anomaly-detection.md. Each flag is a prompt to look, never an accusation.
export const WINDOW = 28; // trailing days compared against (the day itself excluded)
export const THRESHOLD = 4; // |robust z| above this is flagged
const MIN_MAD = 1; // floor for MAD (units or movements), so a flat history (MAD = 0) can't divide by 0
const LOSS_HISTORY_DAYS = 365;
const MIN_LOSS_EVENTS = 5; // fewer past losses than this: nothing to compare with yet
const LIST_LIMIT = 200;

type Flag = Omit<NewAnomaly, 'pharmacyId'>;
type Repo = AnomaliesRepository;
const r2 = (x: number) => Math.round(x * 100) / 100;
const plural = (n: number, word: string) => `${r2(n)} ${word}${n === 1 ? '' : 's'}`;

export function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * (x − median) ÷ max(1.4826 × MAD, MIN_MAD). Scale and floor from ml-service/docs/anomaly-evaluation.md:
 * low-volume medicines have MAD = 0 in most windows, so skipping those would miss everything on them.
 */
export function robustZ(x: number, history: number[]) {
  const med = median(history);
  const mad = Math.max(1.4826 * median(history.map((h) => Math.abs(h - med))), MIN_MAD);
  return { z: (x - med) / mad, median: med, mad };
}

function byMedicine<T extends { medicineId: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    if (!groups.has(r.medicineId)) groups.set(r.medicineId, []);
    groups.get(r.medicineId)!.push(r);
  }
  return groups;
}

/**
 * Each day against the WINDOW days before it. Skipped until the medicine has sold for WINDOW days,
 * so days before it existed don't count as zero sales.
 */
export function salesFlags(rows: Awaited<ReturnType<Repo['dailySales']>>): Flag[] {
  const flags: Flag[] = [];
  for (const series of byMedicine(rows).values()) {
    for (let i = WINDOW; i < series.length; i++) {
      const day = series[i];
      if (!day.firstSale || day.firstSale > series[i - WINDOW].day) continue;
      const { z, median: usual } = robustZ(day.units, series.slice(i - WINDOW, i).map((d) => d.units));
      if (Math.abs(z) <= THRESHOLD) continue;
      const spike = z > 0;
      flags.push({
        medicineId: day.medicineId,
        date: day.day,
        type: spike ? 'sales_spike' : 'sales_drop',
        score: r2(z),
        details: {
          reason:
            `Sold ${plural(day.units, 'unit')} on this day; it usually sells about ${r2(usual)} a day ` +
            `(median of the ${WINDOW} days before). ` +
            (spike
              ? 'Worth checking: a bulk sale, a typing mistake, or a real jump in demand?'
              : 'Worth checking: a stockout, sales not entered, or a real fall in demand?'),
          units: day.units,
          median: r2(usual),
        },
      });
    }
  }
  return flags;
}

/** Score = distance outside the band ÷ band width (negative below it). */
export function forecastFlags(rows: Awaited<ReturnType<Repo['forecastMisses']>>): Flag[] {
  return rows.map((f) => {
    const width = Math.max(f.high - f.low, 1);
    const above = f.actual > f.high;
    return {
      medicineId: f.medicineId,
      date: f.day,
      type: 'outside_forecast',
      score: r2(above ? (f.actual - f.high) / width : (f.actual - f.low) / width),
      details: {
        reason:
          `Sold ${plural(f.actual, 'unit')} over the ${f.horizon} days to this date; the forecast expected ` +
          `${r2(f.low)}–${r2(f.high)} (most likely ${r2(f.predicted)}). ` +
          `Worth checking what changed${above ? ' (a promotion, an outbreak, a bulk buyer?)' : ' (a stockout, a substitute?)'}.`,
        horizon: f.horizon,
        actual: f.actual,
        low: f.low,
        high: f.high,
      },
    };
  });
}

/** A medicine-day's units lost against every loss day of the pharmacy in the past year (one-sided). */
export function lossFlags(rows: Awaited<ReturnType<Repo['dailyLosses']>>): Flag[] {
  if (rows.length < MIN_LOSS_EVENTS) return [];
  const history = rows.map((r) => r.units);
  return rows.flatMap((r) => {
    const { z, median: usual } = robustZ(r.units, history);
    if (!r.recent || z <= THRESHOLD) return [];
    return [
      {
        medicineId: r.medicineId,
        date: r.day,
        type: 'stock_loss' as const,
        score: r2(z),
        details: {
          reason:
            `${plural(r.units, 'unit')} adjusted down or written off (${plural(r.movements, 'movement')}); ` +
            `a usual loss day here is about ${r2(usual)} units. Worth checking the reasons recorded on these movements.`,
          units: r.units,
          movements: r.movements,
          median: r2(usual),
        },
      },
    ];
  });
}

/** Pharmacy-wide: manual negative adjustments per day against the WINDOW days before. */
export function frequentFlags(rows: Awaited<ReturnType<Repo['dailyAdjustmentCounts']>>, days: number): Flag[] {
  const flags: Flag[] = [];
  for (let i = Math.max(WINDOW, rows.length - days); i < rows.length; i++) {
    const { z, median: usual } = robustZ(rows[i].movements, rows.slice(i - WINDOW, i).map((d) => d.movements));
    if (z <= THRESHOLD) continue;
    flags.push({
      medicineId: null,
      date: rows[i].day,
      type: 'frequent_adjustments',
      score: r2(z),
      details: {
        reason:
          `${plural(rows[i].movements, 'manual stock reduction')} on this day; usually about ${r2(usual)}. ` +
          'Worth a look at what happened that day.',
        movements: rows[i].movements,
        median: r2(usual),
      },
    });
  }
  return flags;
}

/** One flag per medicine; its day = the latest movement of a mismatched batch. */
export function mismatchFlags(rows: Awaited<ReturnType<Repo['stockMismatches']>>): Flag[] {
  return [...byMedicine(rows).values()].map((batches) => ({
    medicineId: batches[0].medicineId,
    date: batches.map((b) => b.day).sort().at(-1)!,
    type: 'stock_mismatch' as const,
    score: r2(batches.reduce((s, b) => s + Math.abs(b.quantity - b.ledger), 0)),
    details: {
      reason:
        batches.map((b) => `Batch ${b.batchNumber} holds ${r2(b.quantity)} but its movements add up to ${r2(b.ledger)}.`).join(' ') +
        ' This points to a software problem rather than anyone’s mistake: please report it.',
      batches: batches.map(({ batchNumber, quantity, ledger }) => ({ batchNumber, quantity, ledger })),
    },
  }));
}

@Injectable()
export class AnomaliesService {
  constructor(
    private readonly anomalies: AnomaliesRepository,
    private readonly transactions: Transactions,
    private readonly audit: AuditService,
  ) {}

  /**
   * Runs every rule over the last `days` days (yesterday back) and stores new flags. Idempotent.
   * ponytail: on demand only; the nightly run is phase 14's scheduler calling this.
   */
  async detect(pharmacyId: string, days: number) {
    const [sales, misses, losses, counts, mismatches] = await Promise.all([
      this.anomalies.dailySales(pharmacyId, days, WINDOW),
      this.anomalies.forecastMisses(pharmacyId, days),
      this.anomalies.dailyLosses(pharmacyId, LOSS_HISTORY_DAYS, days),
      this.anomalies.dailyAdjustmentCounts(pharmacyId, days + WINDOW),
      this.anomalies.stockMismatches(pharmacyId),
    ]);
    const flags = [
      ...salesFlags(sales),
      ...forecastFlags(misses),
      ...lossFlags(losses),
      ...frequentFlags(counts, days),
      ...mismatchFlags(mismatches),
    ];
    const created = await this.anomalies.insertMany(flags.map((f) => ({ ...f, pharmacyId })));
    return { days, flagged: flags.length, created };
  }

  list(pharmacyId: string, filters: AnomalyFilters) {
    return this.anomalies.list(pharmacyId, filters, LIST_LIMIT);
  }

  resolve(
    pharmacyId: string,
    id: string,
    status: 'checked' | 'dismissed',
    note: string | undefined,
    userId: string,
  ) {
    return this.transactions.run(async (tx) => {
      const before = await this.anomalies.lock(pharmacyId, id, tx);
      if (!before) throw new NotFoundException('Anomaly not found');
      const after = await this.anomalies.resolve(id, { status, note: note?.trim() || null, checkedBy: userId }, tx);
      await this.audit.record(
        {
          pharmacyId,
          userId,
          action: 'anomaly.resolve',
          entity: 'anomaly',
          entityId: id,
          before: { status: before.status, note: before.note },
          after: { status: after.status, note: after.note },
        },
        tx,
      );
      return after;
    });
  }
}
