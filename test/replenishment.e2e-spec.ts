import { DB, type Db } from '../src/db/db.module.js';
import { forecasts } from '../src/db/schema.js';
import { createTestApp } from './helpers.js';

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

describe('Replenishment & purchase orders (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('suggests from forecast + stock, and only accepted suggestions become a draft PO that is sent and received', async () => {
    const owner = await t.register('repl-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const find = async (id: string) =>
      ((await api.get(`${base}/replenishment`).expect(200)).body as { medicineId: string }[]).find((i) => i.medicineId === id) as Record<string, unknown>;

    // Medicine settings
    const med = (await api.post(`${base}/medicines`).send({ name: 'Para', leadTimeDays: 7 }).expect(201)).body;
    expect(med).toMatchObject({ leadTimeDays: 7, safetyStock: null });
    expect((await api.patch(`${base}/medicines/${med.id}`).send({ safetyStock: 5 }).expect(200)).body.safetyStock).toBe(5);
    await api.patch(`${base}/medicines/${med.id}`).send({ leadTimeDays: 0 }).expect(400);

    // No forecast: only the override counts
    expect(await find(med.id)).toMatchObject({ forecast: null, targetStock: 5, suggestedQuantity: 5, stockout: null, dismissed: false });
    await api.patch(`${base}/medicines/${med.id}`).send({ safetyStock: null }).expect(200);

    // Forecast of 1 unit a day (written directly: ml-service is covered by forecasting.e2e-spec)
    const generatedAt = new Date(); // one run = one timestamp, as the real refresh writes them
    await t.app.get<Db>(DB).insert(forecasts).values(
      [7, 14, 30].map((h) => ({
        medicineId: med.id, horizonDays: h, predictedUnits: h, method: 'model' as const, modelVersion: 'v1',
        historyEndDate: inDays(-1), generatedAt,
      })),
    );
    await api.post(`${base}/medicines/${med.id}/batches`).send({ batchNumber: 'SOON', expiryDate: inDays(3), quantity: 10 }).expect(201);
    await api.post(`${base}/medicines/${med.id}/batches`).send({ batchNumber: 'LATER', expiryDate: inDays(100), quantity: 2 }).expect(201);
    expect(await find(med.id)).toMatchObject({
      stockNow: 12,
      usableStock: 2, // SOON expires before an order placed today arrives
      onOrder: 0,
      leadDemand: 7,
      safetyStock: 3.5,
      safetyStockSource: 'auto',
      targetStock: 10.5,
      suggestedQuantity: 9,
      stockout: { date: inDays(5), days: 5 },
      expiryRisk: [{ batchNumber: 'SOON', expiryDate: inDays(3), quantity: 10, unitsAtRisk: 6 }],
    });

    // Dismiss / restore
    await api.post(`${base}/replenishment/${med.id}/dismiss`).expect(204);
    expect((await find(med.id)).dismissed).toBe(true);
    await api.delete(`${base}/replenishment/${med.id}/dismiss`).expect(204);
    expect((await find(med.id)).dismissed).toBe(false);

    // Supplier + accept (adjusted to 6, then 3 more onto the same draft)
    const supplier = (await api.post(`${base}/suppliers`).send({ name: 'MedSupply', email: 'orders@medsupply.test' }).expect(201)).body;
    await api.post(`${base}/suppliers`).send({ name: 'MedSupply' }).expect(409);
    const draft = (await api.post(`${base}/replenishment/accept`).send({ supplierId: supplier.id, items: [{ medicineId: med.id, quantity: 6 }] }).expect(200)).body;
    expect(draft).toMatchObject({ status: 'draft', supplierName: 'MedSupply', itemCount: 1, totalUnits: 6 });
    expect(await find(med.id)).toMatchObject({ onOrder: 6, suggestedQuantity: 3 });
    const again = (await api.post(`${base}/replenishment/accept`).send({ supplierId: supplier.id, items: [{ medicineId: med.id, quantity: 3 }] }).expect(200)).body;
    expect(again).toMatchObject({ id: draft.id, totalUnits: 9 });
    expect((await find(med.id)).suggestedQuantity).toBe(0);
    await api.post(`${base}/replenishment/accept`).send({ items: [{ medicineId: '00000000-0000-4000-8000-000000000000', quantity: 1 }] }).expect(404);

    // Draft edits
    const item = again.items[0];
    expect((await api.patch(`${base}/purchase-orders/${draft.id}/items/${item.id}`).send({ quantity: 10, unitCost: 2.5 }).expect(200)).body.items[0]).toMatchObject({ quantity: 10, unitCost: 2.5 });
    await api.patch(`${base}/purchase-orders/${draft.id}`).send({ note: 'Urgent' }).expect(200);
    await api.delete(`${base}/suppliers/${supplier.id}`).expect(409); // used by the PO

    // Send: no more edits
    expect((await api.post(`${base}/purchase-orders/${draft.id}/send`).expect(200)).body).toMatchObject({ status: 'sent', note: 'Urgent' });
    await api.patch(`${base}/purchase-orders/${draft.id}/items/${item.id}`).send({ quantity: 1 }).expect(409);
    await api.post(`${base}/purchase-orders/${draft.id}/send`).expect(409);
    expect((await api.get(`${base}/purchase-orders?status=sent`).expect(200)).body.map((o: { id: string }) => o.id)).toEqual([draft.id]);

    // Receive: every line exactly once, creates the batch through inventory
    await api.post(`${base}/purchase-orders/${draft.id}/receive`).send({ items: [] }).expect(400);
    const line = { itemId: item.id, batchNumber: 'PO-1', expiryDate: inDays(400), quantity: 8 };
    await api.post(`${base}/purchase-orders/${draft.id}/receive`).send({ items: [line, line] }).expect(400);
    const received = (await api.post(`${base}/purchase-orders/${draft.id}/receive`).send({ items: [line] }).expect(200)).body;
    expect(received.status).toBe('received');
    expect(received.items[0]).toMatchObject({ quantity: 10, receivedQuantity: 8, batchNumber: 'PO-1', expiryDate: inDays(400) });

    const detail = (await api.get(`${base}/medicines/${med.id}`).expect(200)).body;
    expect(detail.batches.find((b: { batchNumber: string }) => b.batchNumber === 'PO-1')).toMatchObject({ quantity: 8, unitCost: '2.50' });
    expect(detail.movements[0]).toMatchObject({ type: 'receive', quantity: 8, reason: `Purchase order ${draft.id.slice(0, 8)}` });
    expect(await find(med.id)).toMatchObject({ onOrder: 0, usableStock: 10, suggestedQuantity: 1 }); // ceil(10.5 - 10)
    await api.post(`${base}/purchase-orders/${draft.id}/receive`).send({ items: [line] }).expect(409);
  });

  it('keeps suppliers and orders inside their pharmacy and role-gates writes', async () => {
    const owner = await t.register('repl-scope-owner');
    const other = await t.register('repl-scope-other');
    const staff = await t.register('repl-scope-staff');
    const base = `/pharmacies/${owner.pharmacyId}`;
    await t.api(owner.token).post(`${base}/members`).send({ email: staff.email, role: 'staff' }).expect(201);

    await t.api(staff.token).post(`${base}/suppliers`).send({ name: 'X' }).expect(403);
    const med = (await t.api(owner.token).post(`${base}/medicines`).send({ name: 'Ibu' }).expect(201)).body;
    const draft = (await t.api(staff.token).post(`${base}/replenishment/accept`).send({ items: [{ medicineId: med.id, quantity: 4 }] }).expect(200)).body;
    expect(draft.supplierId).toBeNull();
    await t.api(staff.token).post(`${base}/purchase-orders/${draft.id}/send`).expect(403);

    await t.api(other.token).get(`${base}/purchase-orders/${draft.id}`).expect(403);
    await t.api(other.token).get(`/pharmacies/${other.pharmacyId}/purchase-orders/${draft.id}`).expect(404);
    await t.api(other.token).post(`/pharmacies/${other.pharmacyId}/replenishment/accept`).send({ items: [{ medicineId: med.id, quantity: 1 }] }).expect(404);

    await t.api(staff.token).delete(`${base}/purchase-orders/${draft.id}`).expect(204);
    await t.api(owner.token).get(`${base}/purchase-orders/${draft.id}`).expect(404);
  });
});
