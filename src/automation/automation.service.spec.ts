import type { AnomaliesService } from '../anomalies/anomalies.service.js';
import type { DashboardService } from '../dashboard/dashboard.service.js';
import type { ForecastingService } from '../forecasting/forecasting.service.js';
import type { MailService } from '../mail/mail.service.js';
import type { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import type { ReplenishmentService } from '../replenishment/replenishment.service.js';
import type { AutomationRepository, NewJobRun } from './automation.repository.js';
import { AutomationService } from './automation.service.js';

function setup(failing: { pharmacy?: string; job?: 'forecasts' | 'anomalies' } = {}) {
  const rows: NewJobRun[] = [];
  const repo = {
    pharmacyIds: async () => ['p1', 'p2', 'p3'],
    insertRun: async (r: NewJobRun) => {
      if (r.pharmacyId === failing.pharmacy && !failing.job) throw new Error('db down');
      rows.push(r);
      return r;
    },
  };
  const replenishment = {
    refreshForecasts: async (p: string) =>
      p === failing.pharmacy && failing.job === 'forecasts' ? { refreshed: 0, failed: 4 } : { refreshed: 4, failed: 0 },
  };
  const anomalies = {
    detect: async (p: string) => {
      if (p === failing.pharmacy && failing.job === 'anomalies') throw new Error('boom');
      return { days: 90, flagged: 1, created: 1 };
    },
  };
  const forecasting = { liveAccuracy: async () => ({ days: 90, horizons: [] }) };
  const service = new AutomationService(
    repo as unknown as AutomationRepository,
    replenishment as unknown as ReplenishmentService,
    anomalies as unknown as AnomaliesService,
    forecasting as unknown as ForecastingService,
    {} as DashboardService,
    { listMembers: async () => [] } as unknown as PharmaciesService,
    {} as MailService,
  );
  return { service, rows };
}

const summary = (rows: NewJobRun[]) => rows.map((r) => `${r.pharmacyId} ${r.job} ${r.status}`);

describe('AutomationService.nightly', () => {
  it('runs the four jobs for every pharmacy and records each as ok', async () => {
    const { service, rows } = setup();
    await service.nightly();
    expect(rows).toHaveLength(12);
    expect(rows.every((r) => r.status === 'ok' && r.error === null)).toBe(true);
    expect(rows[1].counts).toEqual({ days: 90, flagged: 1, created: 1 });
  });

  it('records a failed job and still runs the next jobs and pharmacies', async () => {
    const { service, rows } = setup({ pharmacy: 'p2', job: 'anomalies' });
    await service.nightly();
    expect(summary(rows).slice(4, 8)).toEqual([
      'p2 refresh_forecasts ok',
      'p2 detect_anomalies failed',
      'p2 live_accuracy ok',
      'p2 email_digest ok',
    ]);
    expect(rows[5]).toMatchObject({ counts: null, error: 'boom' });
    expect(rows).toHaveLength(12);
  });

  it('marks forecasts failed when none could be refreshed (ml-service down)', async () => {
    const { service, rows } = setup({ pharmacy: 'p1', job: 'forecasts' });
    await service.nightly();
    expect(rows[0]).toMatchObject({ job: 'refresh_forecasts', status: 'failed' });
    expect(rows[0].error).toContain('ml-service');
  });

  it('keeps going when a whole pharmacy blows up (e.g. its row cannot be written)', async () => {
    const { service, rows } = setup({ pharmacy: 'p1' });
    await service.nightly();
    expect([...new Set(rows.map((r) => r.pharmacyId))]).toEqual(['p2', 'p3']);
  });
});

describe('AutomationService.notifications', () => {
  it('counts critical alerts, late orders and stockouts before an order could arrive, minus the seen ones', async () => {
    const alerts = [
      { type: 'out_of_stock', severity: 'critical', medicineId: 'a', medicineName: 'A' },
      { type: 'low_stock', severity: 'warning', medicineId: 'b', medicineName: 'B' },
      { type: 'late_order', severity: 'warning', medicineId: 'c', medicineName: 'C', orderId: 'o1' },
    ];
    const row = (medicineId: string, days: number, onOrder = 0) => ({
      medicineId,
      medicineName: medicineId.toUpperCase(),
      stockout: { days },
      leadTimeDays: 7,
      onOrder,
    });
    const suggestions = [row('a', 0), row('d', 3), row('e', 10), row('f', 3, 5)]; // a: already out; e: in time; f: ordered
    const service = new AutomationService(
      { seenKeys: async () => ['late_order:c:o1'] } as unknown as AutomationRepository,
      { list: async () => suggestions } as unknown as ReplenishmentService,
      {} as AnomaliesService,
      {} as ForecastingService,
      { alerts: async () => alerts } as unknown as DashboardService,
      {} as PharmaciesService,
      {} as MailService,
    );
    const n = await service.notifications('p', 'u');
    expect(n.alerts.map((a) => [a.key, a.unread])).toEqual([
      ['out_of_stock:a', true],
      ['late_order:c:o1', false],
      ['stockout_soon:d', true],
    ]);
    expect(n.unread).toBe(2);
  });
});
