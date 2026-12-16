import { createTestApp } from './helpers.js';

// Phase 10 testing checklist: the gaps the feature specs don't already cover (see plans/phase-10-finalize.md).
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('Phase 10 checklist (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  const setup = async (name: string) => {
    const owner = await t.register(name);
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const med = (await api.post(`${base}/medicines`).send({ name: 'Paracetamol', atcCode: 'N02BE', sellingPrice: 2 }).expect(201)).body
      .id as string;
    const stock = async () => (await api.get(`${base}/medicines/${med}`).expect(200)).body.stock as number;
    return { owner, base, api, med, stock };
  };

  it('five concurrent HTTP sales on the last unit: exactly one succeeds, stock ends at 0', async () => {
    const { base, api, med, stock } = await setup('fin-race');
    await api.post(`${base}/medicines/${med}/batches`).send({ batchNumber: 'LAST', expiryDate: inDays(100), quantity: 1 }).expect(201);

    const statuses = await Promise.all(
      Array.from({ length: 5 }, () => api.post(`${base}/sales`).send({ items: [{ medicineId: med, quantity: 1 }] }).then((r) => r.status)),
    );
    expect(statuses.sort((a, b) => a - b)).toEqual([201, 409, 409, 409, 409]);
    expect(await stock()).toBe(0);
    expect((await api.get(`${base}/sales?source=app&medicineId=${med}`).expect(200)).body.total).toBe(1);
  });

  it('CSV import over HTTP: bad dates, negative quantities, unknown medicines, duplicates, empty file', async () => {
    const { base, api, stock } = await setup('fin-import');
    const upload = (csv: string, dryRun: boolean) => api.post(`${base}/sales/import?dryRun=${dryRun}`).attach('file', Buffer.from(csv), 's.csv');

    const bad = [
      'date,medicine,quantity',
      '01/03/2025,N02BE,1', // not ISO
      '2025-02-30,N02BE,1', // no such day
      '2025-03-01,N02BE,-2', // negative
      '2025-03-01,Aspirin,1', // unknown
      '2025-03-02,N02BE,4',
      '2025-03-02,paracetamol,4', // duplicate of the row above (name vs ATC code)
    ].join('\n');
    const dry = (await upload(bad, true).expect(201)).body;
    expect(dry.valid).toBe(1);
    expect(dry.errors.map((e: { row: number }) => e.row)).toEqual([2, 3, 4, 5, 7]);
    expect((await upload(bad, false).expect(400)).body.message).toBe('CSV has errors');

    for (const empty of ['', 'date,medicine,quantity\n']) {
      expect((await upload(empty, true).expect(201)).body).toMatchObject({ valid: 0, errors: [expect.any(Object)] });
      await upload(empty, false).expect(400);
    }
    await api.post(`${base}/sales/import?dryRun=false`).expect(400); // no file at all

    // Nothing above was written; two uploads of the same day at once: the lock lets exactly one in.
    expect((await api.get(`${base}/sales?source=import`).expect(200)).body.total).toBe(0);
    const good = 'date,medicine,quantity\n2025-03-05,N02BE,2\n';
    const statuses = (await Promise.all([upload(good, false), upload(good, false)])).map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 400]);
    expect((await api.get(`${base}/sales?source=import`).expect(200)).body.total).toBe(1);
    expect(await stock()).toBe(0); // history never touches stock
  });

  it('ml-service down: forecasts degrade, everything else keeps working', async () => {
    const saved = process.env.ML_SERVICE_URL;
    process.env.ML_SERVICE_URL = 'http://127.0.0.1:1'; // nothing listens there
    try {
      const { base, api, med, stock } = await setup('fin-ml-down');
      const quiet = (await api.post(`${base}/medicines`).send({ name: 'No history' }).expect(201)).body.id as string;
      await api.post(`${base}/sales/import?dryRun=false`).attach('file', Buffer.from(`date,medicine,quantity\n${inDays(-3)},N02BE,4\n`), 'h.csv').expect(201);

      expect((await api.post(`${base}/medicines/${med}/forecast`).expect(200)).body).toEqual({ forecast: null, stale: true, error: 'unavailable' });
      expect((await api.post(`${base}/medicines/${quiet}/forecast`).expect(200)).body).toEqual({ forecast: null, stale: true, error: 'not_enough_history' });
      expect((await api.post(`${base}/replenishment/refresh-forecasts`).expect(200)).body).toEqual({ refreshed: 0, failed: 2 });
      expect((await api.get(`${base}/model`).expect(200)).body.offline).toBeNull();

      const list = (await api.get(`${base}/replenishment`).expect(200)).body as { medicineId: string; forecast: unknown }[];
      expect(list.find((i) => i.medicineId === med)).toMatchObject({ forecast: null });
      await api.post(`${base}/medicines/${med}/batches`).send({ batchNumber: 'B', expiryDate: inDays(100), quantity: 5 }).expect(201);
      await api.post(`${base}/sales`).send({ items: [{ medicineId: med, quantity: 2 }] }).expect(201);
      expect(await stock()).toBe(3);
      await api.get(`${base}/dashboard/stats`).expect(200);
    } finally {
      process.env.ML_SERVICE_URL = saved;
    }
  });
});
