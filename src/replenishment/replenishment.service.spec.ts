import type { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import type { ForecastingService } from '../forecasting/forecasting.service.js';
import type { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import type { ReplenishmentRepository } from './replenishment.repository.js';
import {
  cumulativeDemand,
  ReplenishmentService,
  simulate,
  suggest,
} from './replenishment.service.js';

const DAY = 86_400_000;
const inDays = (n: number) =>
  new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const today = inDays(0);
const perDay = { units7: 7, units14: 14, units30: 30 }; // 1 unit a day
const batch = (id: string, days: number, quantity: number) => ({
  id,
  batchNumber: id,
  expiryDate: inDays(days),
  quantity,
});

describe('cumulativeDemand', () => {
  it('interpolates between the horizons and extrapolates past 30 days', () => {
    expect(
      [0, 3, 7, 10, 20, 30, 45].map((d) => cumulativeDemand(perDay, d)),
    ).toEqual([0, 3, 7, 10, 20, 30, 45]);
    expect(cumulativeDemand({ units7: 14, units14: 21, units30: 37 }, 10)).toBe(
      17,
    ); // 14 + 7 × 3/7
  });
});

describe('suggest', () => {
  const base = {
    forecast: perDay,
    leadTimeDays: 7,
    safetyOverride: null,
    usableStock: 0,
    onOrder: 0,
  };

  it('orders lead demand + half a week of safety stock, rounded up', () => {
    expect(suggest(base)).toEqual({
      leadDemand: 7,
      safetyStock: 3.5,
      safetyStockSource: 'auto',
      targetStock: 10.5,
      suggestedQuantity: 11,
    });
  });

  it('with a forecast range, safety stock = high − point over the lead time', () => {
    const high = { units7: 10, units14: 20, units30: 45 }; // p90
    expect(suggest({ ...base, high })).toMatchObject({
      leadDemand: 7,
      safetyStock: 3, // 10 − 7 over the 7-day lead time
      safetyStockSource: 'range',
      suggestedQuantity: 10,
    });
    expect(suggest({ ...base, high, safetyOverride: 2 })).toMatchObject({
      safetyStock: 2,
      safetyStockSource: 'override',
    });
    expect(suggest({ ...base, high: perDay }).safetyStock).toBe(0); // a range that's only the point
  });

  it('subtracts usable stock and what is already on order, never below 0', () => {
    expect(
      suggest({ ...base, usableStock: 4, onOrder: 3 }).suggestedQuantity,
    ).toBe(4); // ceil(10.5 - 7)
    expect(suggest({ ...base, usableStock: 50 }).suggestedQuantity).toBe(0); // already above target
  });

  it('without a forecast only the safety stock override counts', () => {
    expect(suggest({ ...base, forecast: null })).toMatchObject({
      leadDemand: 0,
      safetyStock: 0,
      suggestedQuantity: 0,
    });
    expect(
      suggest({ ...base, forecast: null, safetyOverride: 5 }),
    ).toMatchObject({
      safetyStockSource: 'override',
      targetStock: 5,
      suggestedQuantity: 5,
    });
  });

  it('ignores float noise instead of ordering an extra unit', () => {
    expect(
      suggest({
        ...base,
        forecast: null,
        safetyOverride: 0.3,
        usableStock: 0.1,
        onOrder: 0.2,
      }).suggestedQuantity,
    ).toBe(0);
  });
});

describe('simulate', () => {
  it('sells the first-expiring batch first and flags what it cannot sell in time', () => {
    // A: 10 units, last day = day 4 -> sells 4, 6 thrown away. B: 2 units, sold on days 5 and 6.
    expect(
      simulate([batch('B', 100, 2), batch('A', 3, 10)], perDay, today),
    ).toEqual({
      stockout: { date: inDays(5), days: 5 },
      expiryRisk: [
        {
          batchId: 'A',
          batchNumber: 'A',
          expiryDate: inDays(3),
          quantity: 10,
          unitsAtRisk: 6,
        },
      ],
    });
  });

  it('reports an empty shelf as a stockout today, and enough stock as none', () => {
    expect(simulate([], perDay, today).stockout).toEqual({
      date: today,
      days: 0,
    });
    expect(simulate([batch('A', 200, 100)], perDay, today)).toEqual({
      stockout: null,
      expiryRisk: [],
    });
  });

  it('skips batches that are already expired', () => {
    expect(
      simulate([batch('old', -2, 50), batch('A', 200, 100)], perDay, today),
    ).toEqual({ stockout: null, expiryRisk: [] });
  });
});

describe('ReplenishmentService.list', () => {
  it('only counts batches still usable when the order arrives, and hides dismissed suggestions until a newer forecast', async () => {
    const generatedAt = new Date(Date.now() - DAY);
    const repo = {
      medicines: async () => [
        {
          id: 'm1',
          name: 'Para',
          atcCode: 'N02BE',
          leadTimeDays: 7,
          safetyStock: null,
          reorderDismissedAt: null,
        },
        {
          id: 'm2',
          name: 'Ibu',
          atcCode: null,
          leadTimeDays: 7,
          safetyStock: null,
          reorderDismissedAt: new Date(),
        },
      ],
      batches: async () => [
        { medicineId: 'm1', ...batch('A', 3, 10) }, // gone before an order placed today arrives
        { medicineId: 'm1', ...batch('B', 100, 2) },
      ],
      latestForecasts: async () =>
        [7, 14, 30].map((h) => ({
          medicineId: 'm1',
          horizonDays: h,
          predictedUnits: h,
          method: 'model' as const,
          historyEndDate: inDays(-1),
          generatedAt,
        })),
      onOrder: async () => [{ medicineId: 'm1', units: 1 }],
    };
    const service = new ReplenishmentService(
      repo as unknown as ReplenishmentRepository,
      {} as ForecastingService,
      {} as PurchaseOrdersService,
      {
        today: async () => inDays(0),
        get: async () => ({ safetyStockFromRange: false }),
      } as unknown as PharmaciesService,
    );
    const [para, ibu] = await service.list('p1');
    expect(para).toMatchObject({
      medicineId: 'm1',
      stockNow: 12,
      usableStock: 2,
      onOrder: 1,
      forecast: {
        method: 'model',
        units7: 7,
        units14: 14,
        units30: 30,
        historyEnd: inDays(-1),
      },
      targetStock: 10.5,
      suggestedQuantity: 8, // ceil(10.5 - 2 - 1)
      stockout: { days: 5 },
      dismissed: false,
    });
    expect(ibu).toMatchObject({
      forecast: null,
      suggestedQuantity: 0,
      stockout: null,
      expiryRisk: [],
      dismissed: true,
    });
  });
});
