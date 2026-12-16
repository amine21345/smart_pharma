import { existsSync, readFileSync } from 'node:fs';
import { createTestApp } from './helpers.js';

const inDays = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const KAGGLE = '../ml-service/data/salesdaily.csv';

describe('Sales (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  const setup = async (name: string) => {
    const owner = await t.register(name);
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const med = (
      await api
        .post(`${base}/medicines`)
        .send({ name: 'Paracetamol', atcCode: 'N02BE', sellingPrice: 2 })
        .expect(201)
    ).body;
    return { owner, base, api, med };
  };
  const stockOf = async (
    api: ReturnType<typeof t.api>,
    base: string,
    id: string,
  ) =>
    (await api.get(`${base}/medicines/${id}`).expect(200)).body.stock as number;

  it('sells FEFO across batches, all-or-nothing, and voids back into the same batches', async () => {
    const { base, api, med } = await setup('sales-owner');
    await api
      .post(`${base}/medicines/${med.id}/batches`)
      .send({ batchNumber: 'LATE', expiryDate: inDays(300), quantity: 10 })
      .expect(201);
    await api
      .post(`${base}/medicines/${med.id}/batches`)
      .send({ batchNumber: 'EARLY', expiryDate: inDays(30), quantity: 3 })
      .expect(201);

    const sale = (
      await api
        .post(`${base}/sales`)
        .send({ items: [{ medicineId: med.id, quantity: 5 }] })
        .expect(201)
    ).body;
    expect(sale).toMatchObject({
      source: 'app',
      voidedAt: null,
      totalUnits: 5,
      userName: 'sales-owner',
    });
    expect(
      sale.items
        .map((i: { batchNumber: string; quantity: number }) => [
          i.batchNumber,
          i.quantity,
        ])
        .sort(),
    ).toEqual([
      ['EARLY', 3],
      ['LATE', 2],
    ]);
    expect(await stockOf(api, base, med.id)).toBe(8);

    // Second line is short: nothing from the first line may stick.
    const short = await api
      .post(`${base}/sales`)
      .send({
        items: [
          { medicineId: med.id, quantity: 1 },
          { medicineId: med.id, quantity: 100 },
        ],
      })
      .expect(409);
    expect(short.body.message).toBe('Only 7 of Paracetamol in stock');
    expect(await stockOf(api, base, med.id)).toBe(8);
    await api
      .post(`${base}/sales`)
      .send({
        items: [
          { medicineId: '00000000-0000-4000-8000-000000000000', quantity: 1 },
        ],
      })
      .expect(404);

    const today = new Date().toISOString().slice(0, 10);
    const summary = await api
      .get(`${base}/sales/summary?groupBy=day&medicineId=${med.id}`)
      .expect(200);
    expect(summary.body).toEqual([{ period: today, units: 5, revenue: 10 }]);

    const voided = (await api.post(`${base}/sales/${sale.id}/void`).expect(201))
      .body;
    expect(voided.voidedAt).not.toBeNull();
    expect(await stockOf(api, base, med.id)).toBe(13);
    await api.post(`${base}/sales/${sale.id}/void`).expect(409);
    expect(
      (await api.get(`${base}/sales/summary?medicineId=${med.id}`).expect(200))
        .body,
    ).toEqual([]);

    const list = await api
      .get(`${base}/sales?source=app&medicineId=${med.id}`)
      .expect(200);
    expect(list.body).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 20,
      items: [{ id: sale.id }],
    });
  });

  it('imports history after a dry run, without touching stock', async () => {
    const { owner, base, api, med } = await setup('import-owner');
    const upload = (csv: string, dryRun: boolean) =>
      api
        .post(`${base}/sales/import?dryRun=${dryRun}`)
        .attach('file', Buffer.from(csv), 'sales.csv');

    const bad =
      'date,medicine,quantity\n2025-03-01,N02BE,3.5\n2025-03-02,Aspirin,1\n';
    expect((await upload(bad, true).expect(201)).body).toEqual({
      valid: 1,
      errors: [
        {
          row: 3,
          message: 'Unknown medicine "Aspirin" (use its name or ATC code)',
        },
      ],
    });
    expect((await upload(bad, false).expect(400)).body).toMatchObject({
      message: 'CSV has errors',
      errors: [{ row: 3 }],
    });
    expect((await upload(bad, false).expect(400)).body).toMatchObject({
      message: 'CSV has errors',
      errors: [{ row: 3 }],
    });

    const good =
      'date,medicine,quantity\n2025-03-01,N02BE,3.5\n2025-03-02,paracetamol,2\n2025-03-03,N02BE,0\n';
    expect((await upload(good, false).expect(201)).body).toEqual({
      imported: 2,
      days: 2,
    });
    // Days that got a sale are now "already imported"; the all-zero day stored nothing, so it stays importable.
    expect(
      (await upload(good, true).expect(201)).body.errors.map(
        (e: { row: number }) => e.row,
      ),
    ).toEqual([2, 3]);
    expect(await stockOf(api, base, med.id)).toBe(0);

    const month = await api
      .get(`${base}/sales/summary?groupBy=month&from=2025-03-01&to=2025-03-31`)
      .expect(200);
    expect(month.body).toEqual([
      { period: '2025-03-01', units: 5.5, revenue: null },
    ]);

    const imported = (await api.get(`${base}/sales?source=import`).expect(200))
      .body.items[0];
    expect(imported).toMatchObject({
      source: 'import',
      userName: null,
      items: [{ batchNumber: null }],
    });
    await api.post(`${base}/sales/${imported.id}/void`).expect(400);

    // Staff can sell but not import or void.
    const staff = await t.register('import-staff');
    await api
      .post(`/pharmacies/${owner.pharmacyId}/members`)
      .send({ email: staff.email, role: 'staff' })
      .expect(201);
    await t
      .api(staff.token)
      .post(`${base}/sales/import`)
      .attach('file', Buffer.from(good), 'x.csv')
      .expect(403);
    await t
      .api(staff.token)
      .post(`${base}/sales/${imported.id}/void`)
      .expect(403);
  });

  it.skipIf(!existsSync(KAGGLE))(
    'dry-runs a melted Kaggle salesdaily.csv with 0 errors',
    async () => {
      const { owner } = await setup('kaggle-owner');
      const base = `/pharmacies/${owner.pharmacyId}`;
      const api = t.api(owner.token);
      const codes = ['M01AB', 'M01AE', 'N02BA', 'N05B', 'N05C', 'R03', 'R06']; // N02BE made by setup
      for (const atcCode of codes)
        await api
          .post(`${base}/medicines`)
          .send({ name: atcCode, atcCode })
          .expect(201);

      // wide (datum M/D/YYYY + one column per code) -> long (date,medicine,quantity) with ISO dates
      const [header, ...lines] = readFileSync(KAGGLE, 'utf8')
        .trim()
        .split(/\r?\n/);
      const cols = header.split(',');
      const melted = ['date,medicine,quantity'];
      for (const line of lines) {
        const cells = line.split(',');
        const [m, d, y] = cells[0].split('/');
        const date = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
        for (const code of [...codes, 'N02BE']) {
          melted.push(
            `${date},${code},${Math.round(Number(cells[cols.indexOf(code)]) * 100) / 100}`,
          );
        }
      }

      const res = await api
        .post(`${base}/sales/import?dryRun=true`)
        .attach('file', Buffer.from(melted.join('\n')), 'kaggle.csv')
        .expect(201);
      expect(res.body).toEqual({ valid: melted.length - 1, errors: [] });
    },
  );

  it('emails a receipt; the audit keeps the sale, not the address', async () => {
    const { base, api, med } = await setup('receipt-mail');
    await api.post(`${base}/medicines/${med.id}/batches`).send({ batchNumber: 'R1', expiryDate: inDays(100), quantity: 5 }).expect(201);
    const sale = (await api.post(`${base}/sales`).send({ items: [{ medicineId: med.id, quantity: 1 }] }).expect(201)).body;
    await api.post(`${base}/sales/${sale.id}/email`).send({ to: 'not-an-email' }).expect(400);
    await api.post(`${base}/sales/${sale.id}/email`).send({ to: 'customer@example.test' }).expect(204);
    const audit = (await api.get(`${base}/audit?action=sale.email_receipt`).expect(200)).body.items;
    expect(audit).toMatchObject([{ entity: 'sale', entityId: sale.id, before: null, after: null }]);
    expect(JSON.stringify(audit)).not.toContain('customer@example.test');
  });
});
