import { createTestApp } from './helpers.js';

const inDays = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const today = inDays(0); // new pharmacies use UTC

describe('Reports & audit trail (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('reports sales, margin, stock value and losses, and traces every sensitive change to a person', async () => {
    const owner = await t.register('report-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const range = `from=${today}&to=${today}`;

    // A: 11 per unit incl. 10 % tax (10 ex tax), cost 4. B: stocked, never sold.
    const a = (await api.post(`${base}/medicines`).send({ name: 'Amoxil', sellingPrice: 11, taxRate: 10 }).expect(201)).body.id;
    const b = (await api.post(`${base}/medicines`).send({ name: 'Bactrim', sellingPrice: 5 }).expect(201)).body.id;
    const batchA = (
      await api.post(`${base}/medicines/${a}/batches`).send({ batchNumber: 'A1', expiryDate: inDays(200), quantity: 10, unitCost: 4 }).expect(201)
    ).body.batch.id;
    await api.post(`${base}/medicines/${b}/batches`).send({ batchNumber: 'B1', expiryDate: inDays(200), quantity: 6, unitCost: 2 }).expect(201);

    const sale1 = (await api.post(`${base}/sales`).send({ items: [{ medicineId: a, quantity: 3 }] }).expect(201)).body; // 33, no payment
    await api.post(`${base}/cash-sessions`).send({ openingFloat: 0 }).expect(201);
    await api
      .post(`${base}/sales`)
      .send({ items: [{ medicineId: a, quantity: 2 }], payments: [{ method: 'card', amount: 22 }] })
      .expect(201);
    const sale3 = (
      await api.post(`${base}/sales`).send({ items: [{ medicineId: a, quantity: 1 }], discount: { type: 'percent', value: 50 } }).expect(201)
    ).body; // 50 % > the 10 % staff limit: audited
    await api.post(`${base}/sales/${sale3.id}/void`).expect(201);
    await api
      .post(`${base}/sales/${sale1.id}/returns`)
      .send({ items: [{ saleItemId: sale1.items[0].id, quantity: 1, restock: true }], reason: 'Wrong item', refundMethod: 'card' })
      .expect(201);
    await api.post(`${base}/batches/${batchA}/write-off`).send({ quantity: 1, category: 'damaged' }).expect(201);
    await api.patch(`${base}/medicines/${a}`).send({ sellingPrice: 13.2 }).expect(200);

    // Sales: sale 1 + 2 (3 voided), 5 units, 55 paid, 5 tax; 1 unit / 11 refunded.
    const [day] = (await api.get(`${base}/reports/sales?${range}&by=day`).expect(200)).body.rows;
    expect(day).toEqual({
      key: today,
      label: today,
      sales: 2,
      units: 5,
      revenue: 55,
      tax: 5,
      discounts: 0,
      refunds: 11,
      returnedUnits: 1,
      net: 44,
    });
    const byPayment = (await api.get(`${base}/reports/sales?${range}&by=payment`).expect(200)).body.rows;
    expect(byPayment).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'not recorded', sales: 1, revenue: 33, refunds: 0 }),
        expect.objectContaining({ key: 'card', sales: 1, revenue: 22, refunds: 11 }),
      ]),
    );

    // Margin ex tax: (5 − 1 returned) units → 40 revenue, cost 4 × 4 = 16.
    const [margin] = (await api.get(`${base}/reports/margin?${range}`).expect(200)).body.rows;
    expect(margin).toMatchObject({ name: 'Amoxil', units: 4, revenue: 40, cost: 16, margin: 24, marginPercent: 60, uncostedUnits: 0 });

    // Stock A: 10 − 5 sold + 1 returned − 1 written off = 5 (× 4); B: 6 (× 2). Nothing yet yesterday.
    const value = (await api.get(`${base}/reports/stock-value`).expect(200)).body;
    expect(value.date).toBe(today);
    expect(value.rows).toEqual([
      expect.objectContaining({ name: 'Amoxil', units: 5, value: 20 }),
      expect.objectContaining({ name: 'Bactrim', units: 6, value: 12 }),
    ]);
    expect((await api.get(`${base}/reports/stock-value?date=${inDays(-1)}`).expect(200)).body.rows).toEqual([]);

    const losses = (await api.get(`${base}/reports/losses?${range}`).expect(200)).body.rows;
    expect(losses).toEqual([expect.objectContaining({ key: 'damaged', lostUnits: 1, lostValue: 4, gainedUnits: 0 })]);

    const slow = (await api.get(`${base}/reports/slow-movers?days=30`).expect(200)).body.rows;
    expect(slow).toEqual([expect.objectContaining({ name: 'Bactrim', units: 6, value: 12, lastSold: null })]);

    expect((await api.get(`${base}/reports/purchases?${range}`).expect(200)).body.rows).toEqual([]);
    await api.get(`${base}/reports/sales?from=${today}&to=${inDays(-1)}`).expect(400);

    const [me] = (await api.get(`${base}/reports/users?${range}`).expect(200)).body.rows;
    expect(me).toMatchObject({ userId: owner.userId, role: 'owner', sales: 2, revenue: 55, returns: 1, refunds: 11, voids: 1, adjustments: 1 });

    // Audit: every sensitive change, with its author.
    const audit = (await api.get(`${base}/audit`).expect(200)).body;
    const actions = audit.items.map((e: { action: string }) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining(['medicine.price', 'sale.discount', 'sale.void', 'sale.return', 'stock.write_off']),
    );
    expect(audit.items.every((e: { userId: string }) => e.userId === owner.userId)).toBe(true);
    const price = (await api.get(`${base}/audit?action=medicine.price&entityId=${a}`).expect(200)).body.items;
    expect(price[0]).toMatchObject({ before: { sellingPrice: 11 }, after: { sellingPrice: 13.2 }, userName: 'report-owner' });

    // Members: roles change with an entry; the last owner can't be demoted or removed.
    const staff = await t.register('report-staff');
    await api.post(`${base}/members`).send({ email: staff.email, role: 'staff' }).expect(201);
    await t.api(staff.token).get(`${base}/audit`).expect(403);
    await t.api(staff.token).get(`${base}/reports/sales?${range}`).expect(403);
    await api.patch(`${base}/members/${staff.userId}`).send({ role: 'pharmacist' }).expect(200);
    await t.api(staff.token).get(`${base}/reports/sales?${range}`).expect(200);
    await t.api(staff.token).get(`${base}/reports/users?${range}`).expect(403); // owner only
    await api.patch(`${base}/members/${owner.userId}`).send({ role: 'staff' }).expect(409);
    await api.delete(`${base}/members/${owner.userId}`).expect(409);
    await api.delete(`${base}/members/${staff.userId}`).expect(200);
    await t.api(staff.token).get(`${base}/reports/sales?${range}`).expect(403);
    const members = (await api.get(`${base}/audit?entity=member`).expect(200)).body.items.map((e: { action: string }) => e.action);
    expect(members).toEqual(['member.remove', 'member.role', 'member.add']);
  });
});
