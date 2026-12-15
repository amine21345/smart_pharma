import type { ForecastingService } from '../forecasting/forecasting.service.js';
import { networkForecast } from '../organizations/organizations.service.js';
import type { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import type { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import { medicineKey } from '../transfers/transfers.service.js';
import type { ReplenishmentRepository } from './replenishment.repository.js';
import { pickTransfer, ReplenishmentService, type TransferSource } from './replenishment.service.js';

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const source = (over: Partial<TransferSource> = {}): TransferSource => ({
  key: 'para',
  pharmacyId: 'p2',
  pharmacyName: 'Branch',
  medicineId: 'b-m1',
  stockNow: 100,
  promised: 0,
  targetStock: 10.5,
  hasForecast: true,
  unitsAtRisk: 0,
  ...over,
});

describe('pickTransfer', () => {
  it('suggests the surplus (stock above their own target), at most what is needed', () => {
    expect(pickTransfer(9, [source()])).toMatchObject({ fromPharmacyId: 'p2', quantity: 9, available: 89, surplus: 89, reason: 'surplus' });
    expect(pickTransfer(500, [source()])?.quantity).toBe(89);
  });

  it('offers units at risk of expiring even without surplus, never more than they hold', () => {
    expect(pickTransfer(20, [source({ stockNow: 12, targetStock: 15, unitsAtRisk: 8.6 })])).toMatchObject({
      quantity: 8,
      surplus: 0,
      reason: 'expiry_risk',
    });
    expect(pickTransfer(20, [source({ stockNow: 3, targetStock: 15, unitsAtRisk: 8 })])?.quantity).toBe(3);
  });

  it('does not count units already promised to another transfer', () => {
    expect(pickTransfer(50, [source({ promised: 80 })])?.quantity).toBe(9); // 100 - 80 = 20 left, target 10.5
    expect(pickTransfer(50, [source({ promised: 95 })])).toBeNull();
  });

  it('skips siblings without a forecast or anything spare, then picks the one that can spare the most', () => {
    expect(pickTransfer(5, [source({ hasForecast: false })])).toBeNull();
    expect(pickTransfer(5, [source({ stockNow: 10 })])).toBeNull();
    expect(pickTransfer(0, [source()])).toBeNull();
    const best = pickTransfer(5, [source({ pharmacyId: 'p3', pharmacyName: 'Small', stockNow: 20 }), source()]);
    expect(best).toMatchObject({ fromPharmacyId: 'p2', quantity: 5 });
  });
});

describe('medicineKey', () => {
  it('matches by GTIN, else by name ignoring case and spaces', () => {
    expect(medicineKey({ gtin: '0123', name: 'A' })).toBe('0123');
    expect(medicineKey({ gtin: null, name: ' Paracetamol 500 ' })).toBe(medicineKey({ gtin: null, name: 'paracetamol 500' }));
  });
});

describe('networkForecast', () => {
  it('sums the locations forecasts per medicine', () => {
    const row = (pharmacyId: string, horizonDays: number, predictedUnits: number, name = 'Para') => ({
      pharmacyId,
      medicineId: `${pharmacyId}-m`,
      name,
      gtin: null,
      horizonDays,
      predictedUnits,
    });
    const [para, ibu] = networkForecast([row('p1', 7, 7), row('p1', 30, 30.1), row('p1', 14, 14), row('p2', 7, 2), row('p2', 30, 9.2, 'PARA'), row('p2', 30, 3, 'Ibu')]);
    expect(para).toEqual({ medicineName: 'Para', units7: 9, units30: 39.3, locations: { p1: { units7: 7, units30: 30.1 }, p2: { units7: 2, units30: 9.2 } } });
    expect(ibu).toMatchObject({ units30: 3, locations: { p2: { units7: 0, units30: 3 } } });
  });
});

describe('ReplenishmentService.list in an organization', () => {
  it('suggests a transfer from a sibling with surplus before ordering, and counts incoming transfers', async () => {
    const generatedAt = new Date(Date.now() - DAY);
    const med = (pharmacyId: string) => ({
      id: `${pharmacyId}-m1`,
      name: 'Para',
      gtin: null,
      atcCode: null,
      leadTimeDays: 7,
      safetyStock: null,
      shelfLifeDays: 730,
      reorderDismissedAt: null,
    });
    const stock: Record<string, number> = { p1: 2, p2: 100 };
    let incoming = 0;
    const repo = {
      medicines: async (p: string) => [med(p)],
      batches: async (p: string) => [{ medicineId: `${p}-m1`, id: `${p}-b`, batchNumber: 'X', expiryDate: inDays(400), quantity: stock[p] }],
      latestForecasts: async (p: string) =>
        [7, 14, 30].map((h) => ({
          medicineId: `${p}-m1`,
          horizonDays: h,
          predictedUnits: h, // 1 a day: target = 7 + 3.5
          highUnits: null,
          method: 'model' as const,
          historyEndDate: inDays(-1),
          generatedAt,
        })),
      onOrder: async () => [],
      transfersIn: async (p: string) => (p === 'p1' && incoming ? [{ medicineId: 'p1-m1', units: incoming }] : []),
      transfersPromised: async () => [],
      siblings: async () => [{ id: 'p2', name: 'Branch' }],
    };
    const service = new ReplenishmentService(
      repo as unknown as ReplenishmentRepository,
      {} as ForecastingService,
      { activeProducts: async () => [], supplierStats: async () => new Map() } as unknown as PurchaseOrdersService,
      {
        today: async () => inDays(0),
        get: async () => ({ safetyStockFromRange: false, organizationId: 'o1' }),
      } as unknown as PharmaciesService,
    );

    const [row] = await service.list('p1');
    expect(row).toMatchObject({
      targetStock: 10.5,
      transfer: { fromPharmacyId: 'p2', fromPharmacyName: 'Branch', fromMedicineId: 'p2-m1', quantity: 9, surplus: 89, orderWithoutTransfer: 9 },
      suggestedQuantity: 0, // the transfer covers it all
    });

    incoming = 9; // the transfer was requested: nothing left to suggest
    const [after] = await service.list('p1');
    expect(after).toMatchObject({ incomingTransfers: 9, transfer: null, suggestedQuantity: 0 });
  });
});
