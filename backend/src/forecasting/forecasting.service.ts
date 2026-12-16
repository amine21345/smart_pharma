import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales/sales.service.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import {
  ForecastingRepository,
  type ForecastRow,
} from './forecasting.repository.js';

const DAY = 86_400_000;
const HISTORY_DAYS = 730;
const HORIZONS = [7, 14, 30];
const TIMEOUT_MS = 5_000;
const LIVE_ACCURACY_DAYS = 90;

export type ForecastError = 'not_enough_history' | 'unavailable';
type Method = ForecastRow['method'];
type Driver = { label: string; units: number };
type MlResponse = {
  model_version: string | null;
  history_end: string;
  forecasts: {
    horizon: number;
    units: number;
    low?: number | null;
    high?: number | null;
    method: Method;
    drivers?: Driver[];
  }[];
};

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Daily totals -> ml-service history. Complete days only (the caller stops at yesterday).
 * Days without sales may be left out (ml-service counts them as 0), but `yesterday` is always
 * sent: ml-service takes the last posted date as history_end, so trailing zero days would vanish.
 */
export function toHistory(
  days: { period: string; units: number }[],
  yesterday: string,
) {
  const history = days
    .filter((d) => d.period <= yesterday)
    .map((d) => ({ date: d.period, units: d.units }));
  if (!history.some((d) => d.date === yesterday))
    history.push({ date: yesterday, units: 0 });
  return history;
}

const toForecast = (rows: ForecastRow[]) =>
  rows.length
    ? {
        modelVersion: rows.find((r) => r.modelVersion)?.modelVersion ?? null,
        generatedAt: rows[0].generatedAt,
        historyEnd: rows[0].historyEndDate,
        horizons: rows.map((r) => ({
          horizon: r.horizonDays,
          units: r.predictedUnits,
          low: r.lowUnits,
          high: r.highUnits,
          method: r.method,
          drivers: r.drivers ?? [],
        })),
      }
    : null;

@Injectable()
export class ForecastingService {
  private readonly logger = new Logger(ForecastingService.name);

  constructor(
    private readonly forecasts: ForecastingRepository,
    private readonly sales: SalesService,
    private readonly pharmacies: PharmaciesService,
  ) {}

  /** Latest saved forecast. Never calls ml-service. */
  async get(pharmacyId: string, medicineId: string) {
    await this.ensureMedicine(pharmacyId, medicineId);
    return {
      forecast: toForecast(await this.forecasts.latest(medicineId)),
      stale: false,
      error: null,
    };
  }

  /** Regenerate from sales history. On any failure: the previous forecast (or null), stale, never a 500. */
  async regenerate(pharmacyId: string, medicineId: string) {
    await this.ensureMedicine(pharmacyId, medicineId);
    const now = Date.now();
    const today = Date.parse(await this.pharmacies.today(pharmacyId));
    const yesterday = isoDate(today - DAY);
    const days = await this.sales.summary(pharmacyId, {
      groupBy: 'day',
      medicineId,
      from: isoDate(today - HISTORY_DAYS * DAY),
      to: yesterday,
    });
    if (!days.some((d) => d.units > 0))
      return this.failed(medicineId, 'not_enough_history');

    const result = await this.ml<MlResponse>('/forecast', {
      history: toHistory(days, yesterday),
      horizons: HORIZONS,
    });
    if (typeof result === 'string') return this.failed(medicineId, result);
    if (!Array.isArray(result?.forecasts) || !result.history_end) {
      this.logger.warn('ml-service answered with an unexpected body');
      return this.failed(medicineId, 'unavailable');
    }

    const generatedAt = new Date(now);
    await this.forecasts.insertMany(
      result.forecasts.map((f) => ({
        medicineId,
        horizonDays: f.horizon,
        predictedUnits: round2(f.units),
        lowUnits: f.low == null ? null : round2(f.low),
        highUnits: f.high == null ? null : round2(f.high),
        method: f.method,
        drivers: f.drivers ?? [],
        modelVersion: f.method === 'model' ? result.model_version : null,
        historyEndDate: result.history_end,
        generatedAt,
      })),
    );
    return {
      forecast: toForecast(await this.forecasts.latest(medicineId)),
      stale: false,
      error: null,
    };
  }

  /**
   * Model page: offline evaluation from ml-service (null if unreachable) + live accuracy of this
   * pharmacy's matured forecasts. The two are never mixed: offline = Kaggle 2019 test set.
   */
  async model(pharmacyId: string) {
    const [offline, live] = await Promise.all([
      this.ml<Record<string, unknown>>('/model'),
      this.liveAccuracy(pharmacyId),
    ]);
    return { offline: typeof offline === 'string' ? null : offline, live };
  }

  /** WAPE of matured forecasts over the last 90 days; also scored nightly (phase 14). */
  async liveAccuracy(pharmacyId: string) {
    return {
      days: LIVE_ACCURACY_DAYS,
      horizons: await this.forecasts.liveAccuracy(pharmacyId, LIVE_ACCURACY_DAYS),
    };
  }

  /** GET without a body, POST with one. Any failure -> an error code, never a throw. */
  private async ml<T>(
    path: string,
    body?: unknown,
  ): Promise<T | ForecastError> {
    const url = process.env.ML_SERVICE_URL;
    if (!url) {
      this.logger.warn('ML_SERVICE_URL is not set');
      return 'unavailable';
    }
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': process.env.ML_API_KEY ?? '',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 422) return 'not_enough_history';
      if (!res.ok) {
        // 401/503 usually mean ML_API_KEY differs between the two .env files
        this.logger.warn(`ml-service ${path} answered ${res.status}`);
        return 'unavailable';
      }
      return (await res.json()) as T;
    } catch (err) {
      this.logger.warn(`ml-service unreachable: ${(err as Error).message}`);
      return 'unavailable';
    }
  }

  private async failed(medicineId: string, error: ForecastError) {
    return {
      forecast: toForecast(await this.forecasts.latest(medicineId)),
      stale: true,
      error,
    };
  }

  private async ensureMedicine(pharmacyId: string, medicineId: string) {
    if (!(await this.forecasts.medicineExists(pharmacyId, medicineId))) {
      throw new NotFoundException('Medicine not found');
    }
  }
}
