import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AnomaliesService } from '../anomalies/anomalies.service.js';
import { DashboardService } from '../dashboard/dashboard.service.js';
import { ForecastingService } from '../forecasting/forecasting.service.js';
import { MailService } from '../mail/mail.service.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { ReplenishmentService } from '../replenishment/replenishment.service.js';
import { AutomationRepository } from './automation.repository.js';
import { digestMails } from './digest.js';

const ANOMALY_DAYS = 90;
const RUNS_LIMIT = 50;

type AlertLike = { type: string; medicineId?: string; batchId?: string; orderId?: string };
/** Stable id of a computed alert: the same problem keeps the same key while it lasts. */
export const alertKey = (a: AlertLike) =>
  [a.type, a.medicineId, a.batchId, a.orderId].filter(Boolean).join(':');
/** Badge-worthy: GET /alerts' critical ones, plus late orders (a warning on the dashboard). */
const isCritical = (a: { type: string; severity: string }) => a.severity === 'critical' || a.type === 'late_order';

type Result = { status: 'ok' | 'failed'; counts: Record<string, unknown> | null; error: string | null };

@Injectable()
export class AutomationService {
  private readonly logger = new Logger(AutomationService.name);

  constructor(
    private readonly automation: AutomationRepository,
    private readonly replenishment: ReplenishmentService,
    private readonly anomalies: AnomaliesService,
    private readonly forecasting: ForecastingService,
    private readonly dashboard: DashboardService,
    private readonly pharmacies: PharmaciesService,
    private readonly mail: MailService,
  ) {}

  /**
   * 02:00 server time, every pharmacy in turn. NIGHTLY_JOBS=off disables it (the e2e config sets it).
   * ponytail: sequential, in the API process; a queue only once a measured run is too slow.
   */
  @Cron('0 2 * * *', { name: 'nightly', disabled: process.env.NIGHTLY_JOBS === 'off' })
  async nightly() {
    for (const id of await this.automation.pharmacyIds()) {
      try {
        await this.runFor(id);
      } catch (err) {
        this.logger.error(`nightly jobs for pharmacy ${id}: ${(err as Error).message}`);
      }
    }
  }

  /** Every job for one pharmacy. A failing job gets a `failed` row and the next job still runs. */
  async runFor(pharmacyId: string) {
    const jobs: [string, () => Promise<Record<string, unknown>>][] = [
      [
        'refresh_forecasts',
        async () => {
          const r = await this.replenishment.refreshForecasts(pharmacyId);
          if (r.failed && !r.refreshed) {
            throw new Error(`No forecast could be refreshed (${r.failed} failed). Is ml-service running?`);
          }
          return r;
        },
      ],
      ['detect_anomalies', () => this.anomalies.detect(pharmacyId, ANOMALY_DAYS)],
      ['live_accuracy', () => this.forecasting.liveAccuracy(pharmacyId)],
      ['email_digest', () => this.sendDigest(pharmacyId)], // last: after today's forecasts
    ];
    const runs = [];
    for (const [job, fn] of jobs) {
      const startedAt = new Date();
      let result: Result;
      try {
        result = { status: 'ok', counts: await fn(), error: null };
      } catch (err) {
        this.logger.warn(`${job} failed for pharmacy ${pharmacyId}: ${(err as Error).message}`);
        result = { status: 'failed', counts: null, error: (err as Error).message };
      }
      runs.push(await this.automation.insertRun({ pharmacyId, job, startedAt, finishedAt: new Date(), ...result }));
    }
    return runs;
  }

  listRuns(pharmacyId: string) {
    return this.automation.listRuns(pharmacyId, RUNS_LIMIT);
  }

  /**
   * Critical alerts (out of stock, expired, recalled, late order from GET /alerts, plus a stockout
   * before a reorder placed today could arrive), each unread unless it was shown when this member
   * last opened the alerts.
   */
  async notifications(pharmacyId: string, userId: string) {
    const [{ critical }, seen] = await Promise.all([this.critical(pharmacyId), this.automation.seenKeys(pharmacyId, userId)]);
    const seenKeys = new Set(seen);
    const items = critical.map((a) => {
      const key = alertKey(a);
      return { ...a, key, unread: !seenKeys.has(key) };
    });
    return { unread: items.filter((a) => a.unread).length, alerts: items };
  }

  /** Critical alerts + reorder suggestions not dismissed, to every member who opted in; nothing when there is nothing. */
  async sendDigest(pharmacyId: string) {
    const members = await this.pharmacies.listMembers(pharmacyId);
    if (!members.some((m) => m.emailDigest)) return { optedIn: 0, sent: 0 };
    const [{ critical, suggestions }, pharmacy] = await Promise.all([
      this.critical(pharmacyId),
      this.pharmacies.get(pharmacyId),
    ]);
    const waiting = suggestions.filter((s) => s.suggestedQuantity > 0 && !s.dismissed);
    const mails = digestMails(pharmacy.name, members, critical, waiting);
    for (const m of mails) await this.mail.send(m);
    return { optedIn: members.filter((m) => m.emailDigest).length, sent: mails.length };
  }

  private async critical(pharmacyId: string) {
    const [alerts, suggestions] = await Promise.all([
      this.dashboard.alerts(pharmacyId),
      this.replenishment.list(pharmacyId),
    ]);
    const outOfStock = new Set(alerts.filter((a) => a.type === 'out_of_stock').map((a) => a.medicineId));
    const soon = suggestions.flatMap((s) =>
      s.stockout && s.stockout.days < s.leadTimeDays && !s.onOrder && !outOfStock.has(s.medicineId)
        ? [
            {
              type: 'stockout_soon' as const,
              severity: 'critical' as const,
              medicineId: s.medicineId,
              medicineName: s.medicineName,
              days: s.stockout.days,
              leadTimeDays: s.leadTimeDays,
            },
          ]
        : [],
    );
    return { critical: [...alerts.filter(isCritical), ...soon], suggestions };
  }

  /** Stores the keys the member was shown: a critical alert not among them is new next time. */
  async markSeen(pharmacyId: string, userId: string, keys: string[]) {
    await this.automation.markSeen(pharmacyId, userId, [...new Set(keys)]);
  }
}
