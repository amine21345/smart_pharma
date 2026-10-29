import { DB, type Db } from '../src/db/db.module.js';
import { batches } from '../src/db/schema.js';
import { InventoryService } from '../src/inventory/inventory.service.js';
import { createTestApp } from './helpers.js';

const DAY = 86_400_000;
const inDays = (n: number) =>
  new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const today = inDays(0);

describe('Dashboard & alerts (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('computes stats, alerts, top sellers and movements from known data', async () => {
    const owner = await t.register('dash-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const medicine = async (name: string, minStock: number) =>
      (
        await api
          .post(`${base}/medicines`)
          .send({ name, minStock, sellingPrice: 2 })
          .expect(201)
      ).body.id as string;
    const receive = (
      id: string,
      batchNumber: string,
      days: number,
      quantity: number,
      unitCost?: number,
    ) =>
      api
        .post(`${base}/medicines/${id}/batches`)
        .send({ batchNumber, expiryDate: inDays(days), quantity, unitCost })
        .expect(201);

    const low = await medicine('Low', 10); // 5 in stock, healthy batch, no cost
    await receive(low, 'L1', 200, 5);
    await medicine('Empty', 0); // never stocked -> out of stock
    const soon = await medicine('Soon', 0); // 20 expiring in 10 days, cost 2.5, then 3 sold
    await receive(soon, 'S1', 10, 20, 2.5);
    const old = await medicine('Old', 1); // only an expired batch with 4 units -> usable stock 0
    // The API refuses expired batches, so create one directly, filled through move() like any stock.
    const [expired] = await t.app
      .get<Db>(DB)
      .insert(batches)
      .values({
        medicineId: old,
        batchNumber: 'O1',
        expiryDate: inDays(-3),
        quantity: 0,
      })
      .returning();
    await t.app.get(InventoryService).move({
      pharmacyId: owner.pharmacyId,
      batchId: expired.id,
      type: 'receive',
      quantity: 4,
    });

    await api
      .post(`${base}/sales`)
      .send({ items: [{ medicineId: soon, quantity: 3 }] })
      .expect(201);
    const voided = (
      await api
        .post(`${base}/sales`)
        .send({ items: [{ medicineId: low, quantity: 1 }] })
        .expect(201)
    ).body;
    await api.post(`${base}/sales/${voided.id}/void`).expect(201); // excluded everywhere

    expect((await api.get(`${base}/dashboard/stats`).expect(200)).body).toEqual(
      {
        medicines: 4,
        unitsInStock: 22, // 5 + 17; the expired 4 don't count
        lowStock: 1,
        outOfStock: 2, // Empty, Old
        expiringSoon: 1,
        expired: 1,
        salesToday: { sales: 1, units: 3, revenue: 6 },
        salesLast7Days: { sales: 1, units: 3, revenue: 6 },
        inventoryValue: { value: 42.5, batchesWithoutCost: 1 }, // 17 × 2.5; L1 has no cost
        expiryWarningDays: 60,
      },
    );

    const alerts = (await api.get(`${base}/alerts`).expect(200)).body;
    expect(
      alerts.map(
        (a: { type: string; medicineName: string }) =>
          `${a.type}:${a.medicineName}`,
      ),
    ).toEqual([
      'expired:Old',
      'out_of_stock:Empty',
      'out_of_stock:Old',
      'expiring:Soon',
      'low_stock:Low',
    ]);
    expect(alerts[0]).toEqual({
      type: 'expired',
      severity: 'critical',
      medicineId: old,
      medicineName: 'Old',
      batchId: expired.id,
      batchNumber: 'O1',
      expiryDate: inDays(-3),
      quantity: 4,
      days: -3,
    });
    expect(alerts[4]).toEqual({
      type: 'low_stock',
      severity: 'warning',
      medicineId: low,
      medicineName: 'Low',
      stock: 5,
      minStock: 10,
    });
    expect(alerts[4]).toEqual({
      type: 'low_stock',
      severity: 'warning',
      medicineId: low,
      medicineName: 'Low',
      stock: 5,
      minStock: 10,
    });

    expect(
      (
        await api
          .get(`${base}/dashboard/top-sellers?days=7&limit=5`)
          .expect(200)
      ).body,
    ).toEqual([{ medicineId: soon, name: 'Soon', units: 3 }]);
    // in: 5 + 20 + 4 received + 1 back from the void; out: 3 + 1 sold
    expect(
      (await api.get(`${base}/dashboard/movements?days=7`).expect(200)).body,
    ).toEqual([{ date: today, in: 30, out: 4 }]);
    // Chart for all medicines reuses /sales/summary without medicineId.
    expect(
      (
        await api
          .get(`${base}/sales/summary?groupBy=day&from=${inDays(-29)}`)
          .expect(200)
      ).body,
    ).toEqual([{ period: today, units: 3, revenue: 6 }]);

    // Warning window is a pharmacy setting: at 5 days the 10-day batch is no longer "expiring".
    await api.patch(base).send({ expiryWarningDays: 5 }).expect(200);
    expect(
      (await api.get(`${base}/dashboard/stats`).expect(200)).body,
    ).toMatchObject({ expiringSoon: 0, expiryWarningDays: 5 });
    expect(
      (await api.get('/auth/me').expect(200)).body.pharmacies[0],
    ).toMatchObject({ expiryWarningDays: 5 });
    await api.patch(base).send({ expiryWarningDays: 0 }).expect(400);
    await api.get(`${base}/dashboard/top-sellers?limit=51`).expect(400);
  });
});
