import { sql } from 'drizzle-orm';
import { Transactions } from '../src/db/db.module.js';
import { InventoryService } from '../src/inventory/inventory.service.js';
import { createTestApp } from './helpers.js';

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('Inventory (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  const newMedicine = async (token: string, pharmacyId: string, body: object = {}) =>
    (
      await t
        .api(token)
        .post(`/pharmacies/${pharmacyId}/medicines`)
        .send({ name: 'Paracetamol', strength: '500 mg', atcCode: 'N02BE01', minStock: 20, ...body })
        .expect(201)
    ).body as { id: string };

  it('receive 10, sell 3, adjust −1 → stock 6 with 3 movements', async () => {
    const owner = await t.register('inv-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const med = await newMedicine(owner.token, owner.pharmacyId);

    const received = await t
      .api(owner.token)
      .post(`${base}/medicines/${med.id}/batches`)
      .send({ batchNumber: 'L-001', expiryDate: inDays(200), quantity: 10 })
      .expect(201);
    const batchId = received.body.batch.id as string;

    // Phase 4 has no sales endpoint yet: sell through the service the way it will (FEFO + move in one tx).
    const inventory = t.app.get(InventoryService);
    await t.app.get(Transactions).run(async (tx) => {
      for (const pick of await inventory.allocate(owner.pharmacyId, med.id, 3, tx)) {
        await inventory.move({ pharmacyId: owner.pharmacyId, batchId: pick.batchId, type: 'sale', quantity: -pick.quantity }, tx);
      }
    });

    await t.api(owner.token).post(`${base}/batches/${batchId}/adjust`).send({ quantity: -1, reason: 'Broken' }).expect(201);

    const detail = await t.api(owner.token).get(`${base}/medicines/${med.id}`).expect(200);
    expect(detail.body.stock).toBe(6);
    expect(detail.body.batches).toEqual([expect.objectContaining({ id: batchId, quantity: 6, expired: false })]);
    expect(detail.body.movements.map((m: { type: string; quantity: number }) => [m.type, m.quantity])).toEqual([
      ['adjust', -1],
      ['sale', -3],
      ['receive', 10],
    ]);

    // Can't take out more than there is; adjust needs a reason.
    await t.api(owner.token).post(`${base}/batches/${batchId}/return`).send({ quantity: 7 }).expect(409);
    await t.api(owner.token).post(`${base}/batches/${batchId}/adjust`).send({ quantity: -1 }).expect(400);

    const list = await t.api(owner.token).get(`${base}/medicines?search=parac&lowStock=true`).expect(200);
    expect(list.body).toMatchObject({ total: 1, items: [{ id: med.id, stock: 6 }] });

    const history = await t.api(owner.token).get(`${base}/stock-movements?medicineId=${med.id}&type=sale`).expect(200);
    expect(history.body).toEqual([expect.objectContaining({ type: 'sale', quantity: -3, batchNumber: 'L-001' })]);
  });

  it('every flow keeps each batch equal to the sum of its movements, never below 0', async () => {
    const owner = await t.register('inv-ledger');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const med = (await api.post(`${base}/medicines`).send({ name: 'Ledger', sellingPrice: 2 }).expect(201)).body.id;
    const receive = async (batchNumber: string, quantity: number, days: number) =>
      (await api.post(`${base}/medicines/${med}/batches`).send({ batchNumber, expiryDate: inDays(days), quantity }).expect(201)).body
        .batch.id as string;
    await receive('L1', 5, 30);
    const b2 = await receive('L2', 8, 300);
    await receive('L1', 2, 30); // top-up of an existing batch

    const sale = (await api.post(`${base}/sales`).send({ items: [{ medicineId: med, quantity: 9 }] }).expect(201)).body; // FEFO: 7 + 2
    await api
      .post(`${base}/sales/${sale.id}/returns`)
      .send({ items: [{ saleItemId: sale.items[1].id, quantity: 1, restock: true }], reason: 'x', refundMethod: 'cash' })
      .expect(409); // cash refund needs an open till...
    await api
      .post(`${base}/sales/${sale.id}/returns`)
      .send({ items: [{ saleItemId: sale.items[1].id, quantity: 1, restock: true }], reason: 'x', refundMethod: 'card' })
      .expect(201);
    const voided = (await api.post(`${base}/sales`).send({ items: [{ medicineId: med, quantity: 1 }] }).expect(201)).body;
    await api.post(`${base}/sales/${voided.id}/void`).expect(201);
    await api.post(`${base}/batches/${b2}/adjust`).send({ quantity: 3, reason: 'Found' }).expect(201);
    await api.post(`${base}/batches/${b2}/return`).send({ quantity: 2 }).expect(201);
    await api.post(`${base}/batches/${b2}/write-off`).send({ quantity: 1, category: 'damaged' }).expect(201);
    await api.post(`${base}/sales`).send({ items: [{ medicineId: med, quantity: 100 }] }).expect(409); // all-or-nothing
    const count = (await api.post(`${base}/stock-counts`).send({ scope: 'full' }).expect(201)).body;
    for (const line of (await api.get(`${base}/stock-counts/${count.id}`).expect(200)).body.lines) {
      await api.put(`${base}/stock-counts/${count.id}/lines/${line.id}`).send({ counted: 4 }).expect(200);
    }
    await api.post(`${base}/stock-counts/${count.id}/approve`).expect(200);

    const { rows } = await t.app.get(Transactions).run((tx) =>
      tx.execute(sql`
        select b.batch_number, b.quantity, coalesce(sum(mv.quantity), 0) as ledger
        from batches b left join stock_movements mv on mv.batch_id = b.id
        where b.medicine_id = ${med}
        group by b.id order by b.batch_number`),
    );
    // L1: 5 + 2 − 7 sold = 0 (empty batches aren't counted). L2: 8 − 2 sold + 1 returned − 1 + 1 (void)
    // + 3 − 2 − 1 = 7, counted 4.
    expect(rows.map((r) => [r.batch_number, Number(r.quantity), Number(r.ledger)])).toEqual([
      ['L1', 0, 0],
      ['L2', 4, 4],
    ]);
  });

  it('row lock: two concurrent sales cannot both take the last units', async () => {
    const owner = await t.register('race-owner');
    const med = await newMedicine(owner.token, owner.pharmacyId);
    const { body } = await t
      .api(owner.token)
      .post(`/pharmacies/${owner.pharmacyId}/medicines/${med.id}/batches`)
      .send({ batchNumber: 'R-1', expiryDate: inDays(100), quantity: 5 })
      .expect(201);
    const sell = () =>
      t.app.get(InventoryService).move({ pharmacyId: owner.pharmacyId, batchId: body.batch.id, type: 'sale', quantity: -3 });

    const results = await Promise.allSettled([sell(), sell()]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const detail = await t.api(owner.token).get(`/pharmacies/${owner.pharmacyId}/medicines/${med.id}`).expect(200);
    expect(detail.body.stock).toBe(2);
  });

  it('flags batches expiring within N days', async () => {
    const owner = await t.register('exp-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const med = await newMedicine(owner.token, owner.pharmacyId);
    const receive = (batchNumber: string, days: number) =>
      t.api(owner.token).post(`${base}/medicines/${med.id}/batches`).send({ batchNumber, expiryDate: inDays(days), quantity: 5 }).expect(201);
    await receive('SOON', 10);
    await receive('LATER', 300);

    const alerts = await t.api(owner.token).get(`${base}/alerts/expiring?days=30`).expect(200);
    expect(alerts.body).toEqual([expect.objectContaining({ batchNumber: 'SOON', daysLeft: 10 })]);
  });

  it('keeps each pharmacy and role inside its limits', async () => {
    const owner = await t.register('scope-owner');
    const other = await t.register('scope-other');
    const staff = await t.register('scope-staff');
    await t.api(owner.token).post(`/pharmacies/${owner.pharmacyId}/members`).send({ email: staff.email, role: 'staff' }).expect(201);

    const med = await newMedicine(owner.token, owner.pharmacyId);
    const { body } = await t
      .api(owner.token)
      .post(`/pharmacies/${owner.pharmacyId}/medicines/${med.id}/batches`)
      .send({ batchNumber: 'L-9', expiryDate: inDays(100), quantity: 4 })
      .expect(201);
    const batchId = body.batch.id as string;

    // Another pharmacy's owner, going through their own pharmacy: the batch isn't theirs.
    await t.api(other.token).post(`/pharmacies/${other.pharmacyId}/batches/${batchId}/adjust`).send({ quantity: -1, reason: 'x' }).expect(404);
    await t.api(other.token).get(`/pharmacies/${other.pharmacyId}/medicines/${med.id}`).expect(404);
    // Staff can receive/read but not adjust or delete.
    await t.api(staff.token).post(`/pharmacies/${owner.pharmacyId}/batches/${batchId}/adjust`).send({ quantity: -1, reason: 'x' }).expect(403);
    await t.api(staff.token).delete(`/pharmacies/${owner.pharmacyId}/medicines/${med.id}`).expect(403);

    // Has history -> soft delete: gone from the list, movements kept.
    await t.api(owner.token).delete(`/pharmacies/${owner.pharmacyId}/medicines/${med.id}`).expect(200, { deleted: 'soft' });
    await t.api(owner.token).get(`/pharmacies/${owner.pharmacyId}/medicines/${med.id}`).expect(404);
    const unused = await newMedicine(owner.token, owner.pharmacyId, { name: 'Unused' });
    await t.api(owner.token).delete(`/pharmacies/${owner.pharmacyId}/medicines/${unused.id}`).expect(200, { deleted: 'hard' });
  });
});
