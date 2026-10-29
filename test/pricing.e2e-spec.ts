import { localDate } from '../src/pharmacies/timezone.js';
import { createTestApp } from './helpers.js';

const DAY = 86_400_000;
const inDays = (n: number) =>
  new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

describe('Pricing & catalog (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  const setup = async (name: string) => {
    const owner = await t.register(name);
    const base = `/pharmacies/${owner.pharmacyId}`;
    const staff = await t.register(`${name}-staff`);
    const api = t.api(owner.token);
    await api
      .post(`${base}/members`)
      .send({ email: staff.email, role: 'staff' })
      .expect(201);
    return { owner, base, api, staffApi: t.api(staff.token) };
  };

  it('stores receipt settings, currency and timezone (owner only)', async () => {
    const { base, api, staffApi } = await setup('settings');
    expect((await api.get(base).expect(200)).body).toMatchObject({
      currency: 'TND',
      timezone: 'UTC',
      taxId: null,
    });
    const patch = {
      currency: 'IDR',
      timezone: 'Asia/Jakarta',
      taxId: 'MF 123/A',
      receiptFooter: 'Thank you',
    };
    expect((await api.patch(base).send(patch).expect(200)).body).toMatchObject(
      patch,
    );
    await api.patch(base).send({ timezone: 'Mars/Base' }).expect(400);
    await api.patch(base).send({ currency: 'dinar' }).expect(400);
    await staffApi.patch(base).send({ currency: 'EUR' }).expect(403);
  });

  it('prices medicines, records price changes, finds barcodes, shows the margin', async () => {
    const { base, api, staffApi } = await setup('catalog');
    const med = (
      await api
        .post(`${base}/medicines`)
        .send({
          name: 'Doliprane 500',
          sellingPrice: 10.7,
          taxRate: 7,
          gtin: '6190000000017',
          packSize: 10,
          sellBy: 'pack',
          prescriptionRequired: true,
        })
        .expect(201)
    ).body;
    expect(med).toMatchObject({
      sellingPrice: 10.7,
      taxRate: 7,
      gtin: '6190000000017',
      packSize: 10,
      sellBy: 'pack',
      prescriptionRequired: true,
    });

    // Same barcode twice: 409. Search by barcode is exact.
    await api
      .post(`${base}/medicines`)
      .send({ name: 'Other', gtin: '6190000000017' })
      .expect(409);
    expect(
      (
        await api.get(`${base}/medicines?search=6190000000017`).expect(200)
      ).body.items.map((m: { id: string }) => m.id),
    ).toEqual([med.id]);

    // Staff edits the rest, not the price; re-sending the same price (as the edit form does) is fine.
    await staffApi
      .patch(`${base}/medicines/${med.id}`)
      .send({ sellingPrice: 1 })
      .expect(403);
    await staffApi
      .patch(`${base}/medicines/${med.id}`)
      .send({ minStock: 5, sellingPrice: 10.7, taxRate: 7 })
      .expect(200);
    await staffApi
      .post(`${base}/medicines`)
      .send({ name: 'Staff priced', sellingPrice: 1 })
      .expect(403);

    await api
      .patch(`${base}/medicines/${med.id}`)
      .send({ sellingPrice: 10.7 })
      .expect(200); // unchanged: no history row
    await api
      .patch(`${base}/medicines/${med.id}`)
      .send({ sellingPrice: 12.84 })
      .expect(200);

    // 10 units at 0.5 each; price 12.84 per pack of 10, 7 % VAT inside -> 1.2 per unit net.
    await api
      .post(`${base}/medicines/${med.id}/batches`)
      .send({
        batchNumber: 'B1',
        expiryDate: inDays(200),
        quantity: 10,
        unitCost: 0.5,
      })
      .expect(201);
    const detail = (await api.get(`${base}/medicines/${med.id}`).expect(200))
      .body;
    expect(detail.priceHistory).toMatchObject([
      {
        oldPrice: 10.7,
        newPrice: 12.84,
        oldTaxRate: 7,
        newTaxRate: 7,
        userName: 'catalog',
      },
      { oldPrice: null, newPrice: 10.7, newTaxRate: 7 },
    ]);
    expect(detail.margin).toEqual({
      unitPrice: 1.2,
      unitCost: 0.5,
      amount: 0.7,
      percent: 58.33,
    });
  });

  it('snapshots price and tax on each sale, so later price changes never rewrite it', async () => {
    const { base, api } = await setup('snapshot');
    const unpriced = (
      await api.post(`${base}/medicines`).send({ name: 'Unpriced' }).expect(201)
    ).body;
    const med = (
      await api
        .post(`${base}/medicines`)
        .send({ name: 'Amoxil', sellingPrice: 9, taxRate: 7, packSize: 3 })
        .expect(201)
    ).body;
    for (const m of [unpriced, med]) {
      await api
        .post(`${base}/medicines/${m.id}/batches`)
        .send({ batchNumber: 'B', expiryDate: inDays(100), quantity: 30 })
        .expect(201);
    }

    const refused = await api
      .post(`${base}/sales`)
      .send({
        items: [
          { medicineId: med.id, quantity: 1 },
          { medicineId: unpriced.id, quantity: 1 },
        ],
      })
      .expect(400);
    expect(refused.body.message).toBe(
      'Set a selling price for Unpriced before selling it',
    );

    const sale = (
      await api
        .post(`${base}/sales`)
        .send({ items: [{ medicineId: med.id, quantity: 4 }] })
        .expect(201)
    ).body;
    // 4 units of a 3-pack at 9 = 12; 7 % VAT inside = 0.785
    expect(sale).toMatchObject({
      total: 12,
      taxTotal: 0.785,
      items: [{ quantity: 4, unitPrice: 3, taxRate: 7 }],
    });

    await api
      .patch(`${base}/medicines/${med.id}`)
      .send({ sellingPrice: 30, taxRate: 19 })
      .expect(200);
    expect(
      (await api.get(`${base}/sales?source=app`).expect(200)).body.items[0],
    ).toMatchObject({
      total: 12,
      taxTotal: 0.785,
      items: [{ unitPrice: 3, taxRate: 7 }],
    });
    const summary = (await api.get(`${base}/sales/summary`).expect(200)).body;
    expect(summary).toEqual([
      { period: expect.any(String), units: 4, revenue: 12 },
    ]);
    expect(
      (await api.get(`${base}/dashboard/stats`).expect(200)).body.salesToday,
    ).toEqual({ sales: 1, units: 4, revenue: 12 });
  });

  it('updates prices in bulk from a CSV after a dry run', async () => {
    const { base, api, staffApi } = await setup('bulk');
    const a = (
      await api
        .post(`${base}/medicines`)
        .send({ name: 'Aspegic', gtin: '6190000000024' })
        .expect(201)
    ).body;
    const b = (
      await api
        .post(`${base}/medicines`)
        .send({ name: 'Bactrim', sellingPrice: 5 })
        .expect(201)
    ).body;
    const upload = (csv: string, dryRun: boolean) =>
      api
        .post(`${base}/medicines/prices/import?dryRun=${dryRun}`)
        .attach('file', Buffer.from(csv), 'prices.csv');

    const bad = 'medicine,price,taxRate\n6190000000024,3.5,7\nNope,1,\n';
    expect((await upload(bad, true).expect(201)).body).toMatchObject({
      valid: 1,
      errors: [{ row: 3 }],
    });
    await upload(bad, false).expect(400);
    expect(
      (await api.get(`${base}/medicines/${a.id}`).expect(200)).body
        .sellingPrice,
    ).toBeNull();

    const good = 'medicine,price,taxRate\n6190000000024,3.5,7\nbactrim,6,\n';
    expect((await upload(good, false).expect(201)).body).toEqual({
      updated: 2,
    });
    expect(
      (await api.get(`${base}/medicines/${a.id}`).expect(200)).body,
    ).toMatchObject({ sellingPrice: 3.5, taxRate: 7 });
    const bactrim = (await api.get(`${base}/medicines/${b.id}`).expect(200))
      .body;
    expect(bactrim).toMatchObject({ sellingPrice: 6, taxRate: 0 });
    expect(bactrim.priceHistory[0]).toMatchObject({ oldPrice: 5, newPrice: 6 });

    await staffApi
      .post(`${base}/medicines/prices/import`)
      .attach('file', Buffer.from(good), 'p.csv')
      .expect(403);
  });

  it("counts days in the pharmacy's timezone", async () => {
    const { base, api } = await setup('timezone');
    const tz = 'Pacific/Kiritimati'; // UTC+14: its date is ahead of UTC most of the day
    await api.patch(base).send({ timezone: tz }).expect(200);
    const med = (
      await api.post(`${base}/medicines`).send({ name: 'Zyrtec' }).expect(201)
    ).body;
    const expiry = inDays(5);
    await api
      .post(`${base}/medicines/${med.id}/batches`)
      .send({ batchNumber: 'Z', expiryDate: expiry, quantity: 1 })
      .expect(201);

    const daysLeft = (Date.parse(expiry) - Date.parse(localDate(tz))) / DAY;
    const expiring = (
      await api.get(`${base}/alerts/expiring?days=30`).expect(200)
    ).body;
    expect(expiring).toMatchObject([{ batchNumber: 'Z', daysLeft }]);
  });
});
