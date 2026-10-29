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

export type ForecastError = 'not_enough_history' | 'unavailable';
type Method = ForecastRow['method'];
type MlResponse = {
  model_version: string | null;
  history_end: string;
  forecasts: { horizon: number; units: number; method: Method }[];
};

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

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
          method: r.method,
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

    const result = await this.callMl(toHistory(days, yesterday));
    if (typeof result === 'string') return this.failed(medicineId, result);

    const generatedAt = new Date(now);
    await this.forecasts.insertMany(
      result.forecasts.map((f) => ({
        medicineId,
        horizonDays: f.horizon,
        predictedUnits: Math.round(f.units * 100) / 100,
        method: f.method,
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

  private async callMl(
    history: { date: string; units: number }[],
  ): Promise<MlResponse | ForecastError> {
    const url = process.env.ML_SERVICE_URL;
    if (!url) {
      this.logger.warn('ML_SERVICE_URL is not set');
      return 'unavailable';
    }
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/forecast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': process.env.ML_API_KEY ?? '',
        },
        body: JSON.stringify({ history, horizons: HORIZONS }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 422) return 'not_enough_history';
      if (!res.ok) {
        // 401/503 usually mean ML_API_KEY differs between the two .env files
        this.logger.warn(`ml-service answered ${res.status}`);
        return 'unavailable';
      }
      const body = (await res.json()) as MlResponse;
      if (!Array.isArray(body?.forecasts) || !body.history_end) {
        this.logger.warn('ml-service answered with an unexpected body');
        return 'unavailable';
      }
      return body;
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
