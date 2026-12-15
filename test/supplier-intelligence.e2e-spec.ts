import { eq } from 'drizzle-orm';
import { DB, type Db } from '../src/db/db.module.js';
import { forecasts, purchaseOrders } from '../src/db/schema.js';
import { createTestApp } from './helpers.js';

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const ago = (days: number) => new Date(Date.now() - days * DAY);

describe('Supplier intelligence (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('uses supplier catalogs and measured lead times in suggestions, and flags late orders', async () => {
    const owner = await t.register('supint-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const db = t.app.get<Db>(DB);
    const suggestion = async (id: string) =>
      ((await api.get(`${base}/replenishment`).expect(200)).body as { medicineId: string }[]).find((i) => i.medicineId === id) as Record<
        string,
        any
      >;
    const oneUnitADay = (medicineId: string) =>
      db.insert(forecasts).values(
        [7, 14, 30].map((h) => ({
          medicineId, horizonDays: h, predictedUnits: h, method: 'model' as const, modelVersion: 'v1',
          historyEndDate: inDays(-1), generatedAt: new Date(),
        })),
      );

    // Para: 4 units left, 1 sold a day -> runs out during day 3. Other: only for order history. Plain: no catalog.
    const para = (await api.post(`${base}/medicines`).send({ name: 'Para', leadTimeDays: 7 }).expect(201)).body;
    const other = (await api.post(`${base}/medicines`).send({ name: 'Other' }).expect(201)).body;
    const plain = (await api.post(`${base}/medicines`).send({ name: 'Plain', leadTimeDays: 7 }).expect(201)).body;
    expect(para.shelfLifeDays).toBe(730);
    await oneUnitADay(para.id);
    await oneUnitADay(plain.id);
    await api.post(`${base}/medicines/${para.id}/batches`).send({ batchNumber: 'P1', expiryDate: inDays(100), quantity: 4 }).expect(201);

    // Catalogs
    const cheap = (await api.post(`${base}/suppliers`).send({ name: 'Cheap' }).expect(201)).body;
    const quick = (await api.post(`${base}/suppliers`).send({ name: 'Quick' }).expect(201)).body;
    const products = `${base}/suppliers/${quick.id}/products`;
    await api.post(`${base}/suppliers/${cheap.id}/products`).send({ medicineId: para.id, unitPrice: 1, leadTimeDays: 14 }).expect(201);
    const quickPara = (await api.post(products).send({ medicineId: para.id, unitPrice: 2, leadTimeDays: 10, packSize: 12 }).expect(201)).body;
    expect(quickPara).toMatchObject({ unitPrice: 2, leadTimeDays: 10, packSize: 12, minOrderQuantity: 1, active: true });
    await api.post(products).send({ medicineId: para.id, unitPrice: 3, leadTimeDays: 2 }).expect(409); // one row per (supplier, medicine)
    await api.post(products).send({ medicineId: other.id, unitPrice: 2.5, leadTimeDays: 0 }).expect(400);
    await api.post(products).send({ medicineId: '00000000-0000-4000-8000-000000000000', unitPrice: 1, leadTimeDays: 5 }).expect(404);
    const quickOther = (await api.post(products).send({ medicineId: other.id, unitPrice: 2.5, leadTimeDays: 5 }).expect(201)).body;
    expect((await api.patch(`${products}/${quickOther.id}`).send({ active: false }).expect(200)).body.active).toBe(false);
    await api.patch(`${products}/${quickOther.id}`).send({ active: true }).expect(200);
    expect((await api.get(products).expect(200)).body.map((p: { medicineName: string }) => p.medicineName)).toEqual(['Other', 'Para']);

    // Another pharmacy can't reach these
    const stranger = await t.register('supint-stranger');
    await t.api(stranger.token).get(`/pharmacies/${stranger.pharmacyId}/suppliers/${quick.id}/products`).expect(404);

    // No history yet: nobody arrives before day 3, so the fastest promise wins; 9.5 -> 10 -> one pack of 12
    expect(await suggestion(para.id)).toMatchObject({
      supplierId: quick.id,
      leadTimeDays: 10,
      leadTimeSource: 'promised',
      stockout: { days: 3 },
      neededQuantity: 10,
      packSize: 12,
      suggestedQuantity: 12,
    });
    // No catalog: phase 9 behaviour
    expect(await suggestion(plain.id)).toMatchObject({
      supplierId: null,
      suppliers: [],
      leadTimeDays: 7,
      leadTimeSource: 'medicine',
      packSize: 1,
      minOrderQuantity: 1,
      suggestedQuantity: 11,
    });

    // Three received orders from Quick: really 3, 3 and 20 days (the last one late)
    for (const [i, days] of [3, 3, 20].entries()) {
      const draft = (await api.post(`${base}/replenishment/accept`).send({ supplierId: quick.id, items: [{ medicineId: other.id, quantity: 1 }] }).expect(200)).body;
      expect(draft.items[0].unitCost).toBe(2.5); // the catalog price
      const sent = (await api.post(`${base}/purchase-orders/${draft.id}/send`).expect(200)).body;
      expect(Date.parse(sent.expectedAt) - Date.parse(sent.sentAt)).toBe(5 * DAY); // Quick promised 5 days for Other
      await api
        .post(`${base}/purchase-orders/${draft.id}/receive`)
        .send({ items: [{ itemId: draft.items[0].id, batchNumber: `H${i}`, expiryDate: inDays(300), quantity: 1 }] })
        .expect(200);
      await db
        .update(purchaseOrders)
        .set({ sentAt: ago(days), expectedAt: ago(days - 5), receivedAt: new Date() })
        .where(eq(purchaseOrders.id, draft.id));
    }
    const suppliers = (await api.get(`${base}/suppliers`).expect(200)).body as { id: string }[];
    expect(suppliers.find((s) => s.id === quick.id)).toMatchObject({ ordersReceived: 3, medianLeadDays: 3, onTimeRate: 0.67 });
    expect(suppliers.find((s) => s.id === cheap.id)).toMatchObject({ ordersReceived: 0, medianLeadDays: null, onTimeRate: null });

    // Quick's measured 3 days now arrive by the stockout; Cheap (14 days) doesn't, though it's cheaper
    const s = await suggestion(para.id);
    expect(s).toMatchObject({ supplierId: quick.id, leadTimeDays: 3, leadTimeSource: 'measured', neededQuantity: 3, suggestedQuantity: 12 });
    expect(s.suppliers.map((o: any) => [o.supplierName, o.unitPrice, o.leadTimeDays, o.arrivesBeforeStockout, o.onTimeRate])).toEqual([
      ['Cheap', 1, 14, false, null],
      ['Quick', 2, 3, true, 0.67],
    ]);

    // Expiry-aware cap: only 2 units sell within a 2-day shelf life
    await api.patch(`${base}/medicines/${plain.id}`).send({ shelfLifeDays: 2 }).expect(200);
    expect(await suggestion(plain.id)).toMatchObject({ neededQuantity: 11, shelfLifeCap: 2, suggestedQuantity: 2 });
    await api.patch(`${base}/medicines/${plain.id}`).send({ shelfLifeDays: 0 }).expect(400);

    // A sent order past its expected day is late, on the Orders page and in the alerts
    const order = (await api.post(`${base}/replenishment/accept`).send({ supplierId: cheap.id, items: [{ medicineId: para.id, quantity: 12 }] }).expect(200)).body;
    await api.post(`${base}/purchase-orders/${order.id}/send`).expect(200);
    const sentList = async () => (await api.get(`${base}/purchase-orders?status=sent`).expect(200)).body as { id: string; late: boolean }[];
    expect((await sentList()).find((o) => o.id === order.id)?.late).toBe(false); // expected in 14 days
    await db.update(purchaseOrders).set({ sentAt: ago(16), expectedAt: ago(2) }).where(eq(purchaseOrders.id, order.id));
    expect((await sentList()).find((o) => o.id === order.id)?.late).toBe(true);
    const alerts = (await api.get(`${base}/alerts`).expect(200)).body as { type: string }[];
    expect(alerts.filter((a) => a.type === 'late_order')).toEqual([
      expect.objectContaining({ severity: 'warning', orderId: order.id, supplierName: 'Cheap', medicineId: para.id, quantity: 12, days: 2 }),
    ]);

    // Removing a catalog row
    await api.delete(`${base}/suppliers/${quick.id}/products/${quickPara.id}`).expect(204);
    await api.delete(`${base}/suppliers/${quick.id}/products/${quickPara.id}`).expect(404);
  });
});
