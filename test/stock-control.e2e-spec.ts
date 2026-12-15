import { DB, type Db } from '../src/db/db.module.js';
import { batches } from '../src/db/schema.js';
import { InventoryService } from '../src/inventory/inventory.service.js';
import { createTestApp } from './helpers.js';

const inDays = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('Stock counts, write-offs & recalls (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  const setup = async (name: string) => {
    const owner = await t.register(name);
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const medicine = async (name: string) =>
      (await api.post(`${base}/medicines`).send({ name, sellingPrice: 5 }).expect(201)).body.id as string;
    const receive = (medicineId: string, batchNumber: string, quantity: number, extra: object = {}) =>
      api
        .post(`${base}/medicines/${medicineId}/batches`)
        .send({ batchNumber, expiryDate: inDays(200), quantity, unitCost: 2, ...extra });
    const batch = async (...args: Parameters<typeof receive>) =>
      (await receive(...args).expect(201)).body.batch.id as string;
    const stock = async (id: string) => (await api.get(`${base}/medicines/${id}`).expect(200)).body.stock as number;
    const sell = (medicineId: string, quantity: number) =>
      api.post(`${base}/sales`).send({ items: [{ medicineId, quantity }] });
    const alerts = async () =>
      (await api.get(`${base}/alerts`).expect(200)).body.map((a: { type: string; batchNumber?: string }) =>
        `${a.type}:${a.batchNumber ?? ''}`,
      ) as string[];
    return { owner, base, api, medicine, receive, batch, stock, sell, alerts };
  };

  it('blocks a recalled batch from sale and FEFO, and alerts until it is written off', async () => {
    const { base, api, medicine, receive, batch, stock, sell, alerts } = await setup('recall');
    const m = await medicine('Recalled');
    const r1 = await batch(m, 'R1', 10);
    await batch(m, 'R2', 5, { expiryDate: inDays(300) });

    await api.post(`${base}/batches/${r1}/recall`).send({ note: 'Notice 2026-14' }).expect(200);
    expect(await stock(m)).toBe(5); // R1 no longer counts
    await sell(m, 6).expect(409); // only R2's 5 can be sold
    const sale = (await sell(m, 3).expect(201)).body;
    expect(sale.items.map((i: { batchId: string }) => i.batchId)).not.toContain(r1); // FEFO skipped R1
    await receive(m, 'R1', 1).expect(409); // no topping up a recalled batch
    expect(await alerts()).toContain('recalled:R1');

    await api.post(`${base}/batches/${r1}/write-off`).send({ quantity: 10, category: 'recalled' }).expect(201);
    expect(await alerts()).not.toContain('recalled:R1');
    const moves = (await api.get(`${base}/stock-movements?medicineId=${m}`).expect(200)).body;
    expect(moves[0]).toMatchObject({ type: 'adjust', quantity: -10, category: 'recalled', batchNumber: 'R1' });

    await api.delete(`${base}/batches/${r1}/recall`).expect(200);
    await api.post(`${base}/batches/${r1}/write-off`).send({ quantity: 1, category: 'count' }).expect(400); // reserved
  });

  it('writes off every expired batch in one action, with units and value', async () => {
    const { owner, base, api, medicine, batch, stock } = await setup('expired');
    const m = await medicine('Old');
    await batch(m, 'OK', 6);
    // The API refuses expired batches, so create one directly and fill it through move().
    const [expired] = await t.app
      .get<Db>(DB)
      .insert(batches)
      .values({ medicineId: m, batchNumber: 'EXP', expiryDate: inDays(-2), quantity: 0, unitCost: '2.5' })
      .returning();
    await t.app.get(InventoryService).move({ pharmacyId: owner.pharmacyId, batchId: expired.id, type: 'receive', quantity: 4 });

    expect((await api.post(`${base}/write-off-expired`).send({}).expect(200)).body).toEqual({
      batches: 1,
      units: 4,
      value: 10,
      uncosted: 0,
    });
    expect((await api.post(`${base}/write-off-expired`).send({}).expect(200)).body.batches).toBe(0); // nothing left
    expect(await stock(m)).toBe(6);
    const [move] = (await api.get(`${base}/stock-movements?type=expire`).expect(200)).body;
    expect(move).toMatchObject({ batchNumber: 'EXP', quantity: -4, category: 'expired' });
  });

  it('runs a blind count and approves it without counting later sales as losses', async () => {
    const { base, api, medicine, batch, stock, sell } = await setup('count');
    const a = await medicine('Amoxil');
    const b = await medicine('Bactrim');
    const a1 = await batch(a, 'A1', 20);
    await batch(b, 'B1', 10, { location: 'Fridge' });

    const count = (await api.post(`${base}/stock-counts`).send({ scope: 'full' }).expect(201)).body;
    await api.post(`${base}/stock-counts`).send({ scope: 'full' }).expect(409); // one open count at a time

    const blind = (await api.get(`${base}/stock-counts/${count.id}`).expect(200)).body;
    expect(blind.revealed).toBe(false);
    expect(blind.lines).toHaveLength(2);
    expect(blind.lines[0]).not.toHaveProperty('expected');
    const lineA = blind.lines.find((l: { batchId: string }) => l.batchId === a1).id;
    const lineB = blind.lines.find((l: { batchId: string }) => l.batchId !== a1).id;

    await api.put(`${base}/stock-counts/${count.id}/lines/${lineA}`).send({ counted: 18 }).expect(200); // 2 missing
    await sell(a, 5).expect(201); // sold after counting: not a loss
    await api.post(`${base}/stock-counts/${count.id}/approve`).expect(409); // B not counted
    await api.put(`${base}/stock-counts/${count.id}/lines/${lineB}`).send({ counted: 99 }).expect(200);
    await api.put(`${base}/stock-counts/${count.id}/lines/${lineB}`).send({ counted: null }).expect(200); // recount
    await api.put(`${base}/stock-counts/${count.id}/lines/${lineB}`).send({ counted: 10 }).expect(200);

    const review = (await api.get(`${base}/stock-counts/${count.id}?review=true`).expect(200)).body;
    expect(review.lines.find((l: { id: string }) => l.id === lineA)).toMatchObject({
      expected: 20,
      counted: 18,
      difference: -2,
      differenceValue: -4,
    });

    expect((await api.post(`${base}/stock-counts/${count.id}/approve`).expect(200)).body).toEqual({
      lines: 2,
      adjustedLines: 1,
    });
    expect(await stock(a)).toBe(13); // 20 − 5 sold − 2 missing
    expect(await stock(b)).toBe(10);
    await api.put(`${base}/stock-counts/${count.id}/lines/${lineA}`).send({ counted: 1 }).expect(409); // closed

    const [history] = (await api.get(`${base}/stock-counts`).expect(200)).body;
    expect(history).toMatchObject({ status: 'approved', scope: 'Full count', lines: 2, counted: 2, lossValue: -4, gainValue: 0 });

    // A location count only picks that shelf's batches.
    const fridge = (await api.post(`${base}/stock-counts`).send({ scope: 'location', location: 'fridge ' }).expect(201)).body;
    const lines = (await api.get(`${base}/stock-counts/${fridge.id}`).expect(200)).body.lines;
    expect(lines.map((l: { batchNumber: string }) => l.batchNumber)).toEqual(['B1']);
    await api.post(`${base}/stock-counts/${fridge.id}/cancel`).expect(200);
  });
});
