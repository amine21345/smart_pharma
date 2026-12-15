import { eq } from 'drizzle-orm';
import { DB, type Db } from '../src/db/db.module.js';
import { batches } from '../src/db/schema.js';
import { createTestApp } from './helpers.js';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const inDays = (n: number) => daysAgo(-n);

type Anomaly = { id: string; type: string; date: string; medicineId: string | null; status: string; details: { reason: string } };

describe('Anomalies (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('flags a sales spike with a reason, resolves it, and keeps it per pharmacy and role', async () => {
    const owner = await t.register('anomaly-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const med = (await api.post(`${base}/medicines`).send({ name: 'Steady', sellingPrice: 5 }).expect(201)).body.id as string;

    // 45 days of steady sales (5, 6, 7) up to yesterday, with one day of 60 five days ago.
    const csv = Array.from({ length: 45 }, (_, i) => {
      const ago = 45 - i;
      return `${daysAgo(ago)},Steady,${ago === 5 ? 60 : 5 + (i % 3)}`;
    });
    await api
      .post(`${base}/sales/import?dryRun=false`)
      .attach('file', Buffer.from(`date,medicine,quantity\n${csv.join('\n')}\n`), 'h.csv')
      .expect(201);

    // A batch whose quantity no longer matches its movements (only a bug could do this).
    const batch = (
      await api
        .post(`${base}/medicines/${med}/batches`)
        .send({ batchNumber: 'B1', expiryDate: inDays(200), quantity: 10, unitCost: 2 })
        .expect(201)
    ).body.batch.id as string;
    await t.app.get<Db>(DB).update(batches).set({ quantity: 12 }).where(eq(batches.id, batch));

    const run = (await api.post(`${base}/anomalies/detect`).send({ days: 30 }).expect(200)).body;
    expect(run).toEqual({ days: 30, flagged: 2, created: 2 });
    expect((await api.post(`${base}/anomalies/detect`).send({}).expect(200)).body.created).toBe(0); // idempotent

    const open = (await api.get(`${base}/anomalies?status=open`).expect(200)).body as Anomaly[];
    expect(open.map((a) => [a.type, a.date, a.medicineId])).toEqual([
      ['stock_mismatch', daysAgo(0), med],
      ['sales_spike', daysAgo(5), med],
    ]);
    const spike = open[1];
    expect(spike.details.reason).toMatch(/^Sold 60 units on this day; it usually sells about 6 a day/);
    expect(spike.details.reason).toContain('Worth checking');
    expect(open[0].details.reason).toContain('Batch B1 holds 12 but its movements add up to 10.');
    const forChart = (await api.get(`${base}/anomalies?medicineId=${med}&from=${daysAgo(10)}&to=${daysAgo(1)}`).expect(200)).body;
    expect(forChart.map((a: Anomaly) => a.id)).toEqual([spike.id]);

    // Staff see the flags but neither run the check nor close them.
    const staff = await t.register('anomaly-staff');
    await api.post(`${base}/members`).send({ email: staff.email, role: 'staff' }).expect(201);
    const asStaff = t.api(staff.token);
    expect((await asStaff.get(`${base}/anomalies`).expect(200)).body).toHaveLength(2);
    await asStaff.post(`${base}/anomalies/detect`).send({}).expect(403);
    await asStaff.post(`${base}/anomalies/${spike.id}/resolve`).send({ status: 'dismissed' }).expect(403);

    // Checked needs a note; dismissed doesn't.
    await api.post(`${base}/anomalies/${spike.id}/resolve`).send({ status: 'checked' }).expect(400);
    const checked = (
      await api.post(`${base}/anomalies/${spike.id}/resolve`).send({ status: 'checked', note: 'School order, paid' }).expect(200)
    ).body;
    expect(checked).toMatchObject({ status: 'checked', note: 'School order, paid', checkedBy: owner.userId });
    await api.post(`${base}/anomalies/${open[0].id}/resolve`).send({ status: 'dismissed' }).expect(200);
    expect((await api.get(`${base}/anomalies?status=open`).expect(200)).body).toEqual([]);
    expect((await api.get(`${base}/anomalies?status=checked`).expect(200)).body).toMatchObject([
      { id: spike.id, note: 'School order, paid', checkedByName: 'anomaly-owner' },
    ]);
    const audit = (await api.get(`${base}/audit?action=anomaly.resolve`).expect(200)).body.items;
    expect(audit[1]).toMatchObject({ entityId: spike.id, before: { status: 'open' }, after: { status: 'checked' } });

    // A resolved flag doesn't come back on the next run.
    expect((await api.post(`${base}/anomalies/detect`).send({}).expect(200)).body.created).toBe(0);
    expect((await api.get(`${base}/anomalies?status=open`).expect(200)).body).toEqual([]);

    // Another pharmacy sees nothing of it.
    const other = await t.register('anomaly-other');
    const otherApi = t.api(other.token);
    await otherApi.get(`${base}/anomalies`).expect(403);
    await otherApi
      .post(`/pharmacies/${other.pharmacyId}/anomalies/${spike.id}/resolve`)
      .send({ status: 'dismissed' })
      .expect(404);
    expect((await otherApi.get(`/pharmacies/${other.pharmacyId}/anomalies`).expect(200)).body).toEqual([]);
  });
});
