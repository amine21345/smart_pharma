import { createTestApp } from './helpers.js';

const inDays = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('Point of sale (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  const setup = async (name: string) => {
    const owner = await t.register(name);
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const medicine = async (body: object, quantity = 20) => {
      const m = (await api.post(`${base}/medicines`).send(body).expect(201))
        .body;
      await api
        .post(`${base}/medicines/${m.id}/batches`)
        .send({ batchNumber: 'B1', expiryDate: inDays(200), quantity })
        .expect(201);
      return m.id as string;
    };
    const stock = async (id: string) =>
      (await api.get(`${base}/medicines/${id}`).expect(200)).body
        .stock as number;
    return { owner, base, api, medicine, stock };
  };

  it('checks out with discounts and split payments, numbers receipts, returns, and closes the till', async () => {
    const { base, api, medicine, stock } = await setup('pos-owner');
    const a = await medicine({ name: 'Amoxil', sellingPrice: 10, taxRate: 7 });
    const b = await medicine({ name: 'Bactrim', sellingPrice: 30 });

    // No till yet: POS sales are refused, quick sales (no payments) still work.
    const items = [
      { medicineId: a, quantity: 2, discount: { type: 'percent', value: 10 } },
      { medicineId: b, quantity: 1, discount: { type: 'amount', value: 2 } },
    ];
    await api
      .post(`${base}/sales`)
      .send({ items, payments: [{ method: 'cash', amount: 1 }] })
      .expect(409);
    expect(
      (await api.get(`${base}/cash-sessions/current`).expect(200)).body,
    ).toEqual({});
    const till = (
      await api
        .post(`${base}/cash-sessions`)
        .send({ openingFloat: 50 })
        .expect(201)
    ).body;
    await api
      .post(`${base}/cash-sessions`)
      .send({ openingFloat: 0 })
      .expect(409);

    // 20 - 2 + 30 - 2 = 46, then 4.6 off the sale = 41.4
    const sale = { items, discount: { type: 'amount', value: 4.6 } };
    await api
      .post(`${base}/sales`)
      .send({ ...sale, payments: [{ method: 'cash', amount: 40 }] })
      .expect(400);
    await api
      .post(`${base}/sales`)
      .send({ ...sale, payments: [{ method: 'bitcoin', amount: 41.4 }] })
      .expect(400);
    const paid = (
      await api
        .post(`${base}/sales`)
        .send({
          ...sale,
          payments: [
            { method: 'cash', amount: 21.4 },
            { method: 'card', amount: 20 },
          ],
        })
        .expect(201)
    ).body;
    expect(paid).toMatchObject({
      total: 41.4,
      discount: 8.6,
      receiptNumber: 1,
      cashSessionId: till.id,
    });
    expect(paid.payments).toEqual([
      { method: 'cash', amount: 21.4 },
      { method: 'card', amount: 20 },
    ]);
    const lineA = paid.items.find(
      (i: { medicineId: string }) => i.medicineId === a,
    );
    expect(lineA).toMatchObject({
      quantity: 2,
      gross: 20,
      discount: 3.8,
      returnedQuantity: 0,
    });

    // A failed sale (short stock) uses no receipt number.
    await api
      .post(`${base}/sales`)
      .send({ items: [{ medicineId: a, quantity: 999 }] })
      .expect(409);
    const quick = (
      await api
        .post(`${base}/sales`)
        .send({ items: [{ medicineId: b, quantity: 1 }] })
        .expect(201)
    ).body;
    expect(quick).toMatchObject({
      receiptNumber: 2,
      cashSessionId: null,
      total: 30,
    });

    // Partial return: 1 Amoxil back on the shelf, then 1 opened one that can't be resold.
    expect(await stock(a)).toBe(18);
    const ret = { reason: 'Wrong strength', refundMethod: 'cash' };
    await api
      .post(`${base}/sales/${paid.id}/returns`)
      .send({
        ...ret,
        items: [{ saleItemId: lineA.id, quantity: 1, restock: true }],
      })
      .expect(201);
    const after = (
      await api
        .post(`${base}/sales/${paid.id}/returns`)
        .send({
          ...ret,
          items: [{ saleItemId: lineA.id, quantity: 1, restock: false }],
        })
        .expect(201)
    ).body;
    expect(await stock(a)).toBe(19);
    expect(
      after.returns.map((r: { refundAmount: number }) => r.refundAmount),
    ).toEqual([8.1, 8.1]); // (20 - 3.8) / 2
    expect(
      after.items.find((i: { id: string }) => i.id === lineA.id)
        .returnedQuantity,
    ).toBe(2);
    await api
      .post(`${base}/sales/${paid.id}/returns`)
      .send({
        ...ret,
        items: [{ saleItemId: lineA.id, quantity: 1, restock: true }],
      })
      .expect(409);
    await api.post(`${base}/sales/${paid.id}/void`).expect(409); // has returns

    // Till: 50 float + 21.4 cash - 16.2 cash refunds = 55.2 expected.
    const live = (await api.get(`${base}/cash-sessions/current`).expect(200))
      .body;
    expect(live).toMatchObject({
      id: till.id,
      expectedCash: 55.2,
      closedAt: null,
    });
    expect(live.report).toMatchObject({
      sales: { count: 1, total: 41.4, discount: 8.6 },
      returns: { count: 2, amount: 16.2 },
      refunds: [{ method: 'cash', amount: 16.2 }],
    });
    const closed = (
      await api
        .post(`${base}/cash-sessions/${till.id}/close`)
        .send({ countedCash: 55 })
        .expect(201)
    ).body;
    expect(closed).toMatchObject({
      expectedCash: 55.2,
      countedCash: 55,
      difference: -0.2,
    });
    expect(closed.closedAt).not.toBeNull();
    await api
      .post(`${base}/cash-sessions/${till.id}/close`)
      .send({ countedCash: 55 })
      .expect(409);

    // Closed till: its sales can't be voided any more. The quick sale has no till and still can.
    const another = (
      await api
        .post(`${base}/cash-sessions`)
        .send({ openingFloat: 0 })
        .expect(201)
    ).body;
    const late = (
      await api
        .post(`${base}/sales`)
        .send({
          items: [{ medicineId: b, quantity: 1 }],
          payments: [{ method: 'card', amount: 30 }],
        })
        .expect(201)
    ).body;
    await api
      .post(`${base}/cash-sessions/${another.id}/close`)
      .send({ countedCash: 0 })
      .expect(201);
    await api.post(`${base}/sales/${late.id}/void`).expect(409);
    await api.post(`${base}/sales/${quick.id}/void`).expect(201);

    const day = (await api.get(`${base}/cash-sessions/day`).expect(200)).body;
    expect(day.sessions).toHaveLength(2);
    expect(day.report.sales).toMatchObject({
      count: 2,
      total: 71.4,
      voided: 1,
    }); // paid + late; quick voided
    expect(day.report.payments).toEqual([
      { method: 'card', amount: 50 },
      { method: 'cash', amount: 21.4 },
    ]);
  });

  it('asks for a prescription reference and limits staff discounts', async () => {
    const { owner, base, api, medicine } = await setup('pos-rx');
    const rx = await medicine({
      name: 'Xanax',
      sellingPrice: 20,
      prescriptionRequired: true,
    });
    await api
      .post(`${base}/sales`)
      .send({ items: [{ medicineId: rx, quantity: 1 }] })
      .expect(400);
    const sale = (
      await api
        .post(`${base}/sales`)
        .send({
          items: [{ medicineId: rx, quantity: 1 }],
          prescriptionRef: ' RX-2026-114 ',
        })
        .expect(201)
    ).body;
    expect(sale.prescriptionRef).toBe('RX-2026-114');

    const staff = await t.register('pos-staff');
    await api
      .post(`${base}/members`)
      .send({ email: staff.email, role: 'staff' })
      .expect(201);
    const staffApi = t.api(staff.token);
    const line = (pct: number) => ({
      items: [
        {
          medicineId: rx,
          quantity: 1,
          discount: { type: 'percent', value: pct },
        },
      ],
      prescriptionRef: 'RX-1',
    });
    await staffApi.post(`${base}/sales`).send(line(15)).expect(403); // default limit 10 %
    await staffApi.post(`${base}/sales`).send(line(10)).expect(201);
    await api.post(`${base}/sales`).send(line(50)).expect(201); // owner: no limit
    await api
      .patch(base)
      .send({
        maxStaffDiscountPercent: 20,
        paymentMethods: ['cash', 'card', 'cheque'],
      })
      .expect(200);
    await staffApi.post(`${base}/sales`).send(line(15)).expect(201);

    // Staff takes payments on their own till only.
    await staffApi
      .post(`${base}/sales`)
      .send({ ...line(0), payments: [{ method: 'cheque', amount: 20 }] })
      .expect(409);
    await staffApi
      .post(`${base}/cash-sessions`)
      .send({ openingFloat: 0 })
      .expect(201);
    await staffApi
      .post(`${base}/sales`)
      .send({ ...line(0), payments: [{ method: 'cheque', amount: 20 }] })
      .expect(201);
    await staffApi.get(`${base}/cash-sessions/day`).expect(403);
    expect(owner).toBeDefined();
  });

  it('gives concurrent sales distinct, consecutive receipt numbers', async () => {
    const { base, api, medicine } = await setup('pos-race');
    const m = await medicine({ name: 'Zyrtec', sellingPrice: 5 }, 50);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        api
          .post(`${base}/sales`)
          .send({ items: [{ medicineId: m, quantity: 1 }] })
          .expect(201),
      ),
    );
    expect(results.map((r) => r.body.receiptNumber).sort()).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });
});
