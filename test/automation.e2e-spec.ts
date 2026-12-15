import { createTestApp } from './helpers.js';

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

type Notifications = { unread: number; alerts: { key: string; type: string; medicineName: string; unread: boolean }[] };

describe('Automation (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('run-now writes one job_runs row per job; owners only', async () => {
    const owner = await t.register('jobs-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);

    const runs = (await api.post(`${base}/jobs/run`).expect(200)).body;
    expect(runs.map((r: { job: string; status: string }) => `${r.job}:${r.status}`)).toEqual([
      'refresh_forecasts:ok', // no medicines: nothing to refresh, nothing failed
      'detect_anomalies:ok',
      'live_accuracy:ok',
      'email_digest:ok', // nobody opted in
    ]);
    expect(runs[0].counts).toEqual({ refreshed: 0, failed: 0 });
    expect(runs[1].counts).toMatchObject({ days: 90, created: 0 });
    expect(runs[3].counts).toEqual({ optedIn: 0, sent: 0 });

    const listed = (await api.get(`${base}/jobs`).expect(200)).body;
    expect(listed).toHaveLength(4);
    expect(listed[0]).toMatchObject({ pharmacyId: owner.pharmacyId, status: 'ok', error: null });
    expect(new Date(listed[0].finishedAt) >= new Date(listed[0].startedAt)).toBe(true);

    const pharmacist = await t.register('jobs-pharmacist');
    await api.post(`${base}/members`).send({ email: pharmacist.email, role: 'pharmacist' }).expect(201);
    await t.api(pharmacist.token).post(`${base}/jobs/run`).expect(403);
    await t.api(pharmacist.token).get(`${base}/jobs`).expect(403);
    const stranger = await t.register('jobs-stranger');
    await t.api(stranger.token).get(`${base}/jobs`).expect(403);
  });

  it('counts new critical alerts per member until they open them', async () => {
    const owner = await t.register('badge-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const notifications = async (token = owner.token) =>
      (await t.api(token).get(`${base}/notifications`).expect(200)).body as Notifications;
    const seen = (n: Notifications, token = owner.token) =>
      t.api(token).post(`${base}/notifications/seen`).send({ keys: n.alerts.map((a) => a.key) }).expect(204);

    const med = (await api.post(`${base}/medicines`).send({ name: 'Badge', sellingPrice: 5 }).expect(201)).body.id;
    const batch = (
      await api.post(`${base}/medicines/${med}/batches`).send({ batchNumber: 'B1', expiryDate: inDays(200), quantity: 2 }).expect(201)
    ).body.batch.id;
    expect(await notifications()).toEqual({ unread: 0, alerts: [] });

    // Selling out the last units makes a new out-of-stock alert: the badge goes up.
    await api.post(`${base}/batches/${batch}/adjust`).send({ quantity: -2, reason: 'Broken' }).expect(201);
    const before = await notifications();
    expect(before.unread).toBe(1);
    expect(before.alerts).toMatchObject([{ type: 'out_of_stock', medicineName: 'Badge', unread: true }]);

    // A staff member has their own read state.
    const staff = await t.register('badge-staff');
    await api.post(`${base}/members`).send({ email: staff.email, role: 'staff' }).expect(201);

    await seen(before);
    const after = await notifications();
    expect(after.unread).toBe(0);
    expect(after.alerts).toMatchObject([{ type: 'out_of_stock', unread: false }]);
    expect((await notifications(staff.token)).unread).toBe(1);

    // Another one appears: only that one is new.
    await api.post(`${base}/medicines`).send({ name: 'Never stocked', sellingPrice: 5 }).expect(201);
    const next = await notifications();
    expect(next.unread).toBe(1);
    expect(next.alerts.find((a) => a.unread)?.medicineName).toBe('Never stocked');

    await t.api(owner.token).post(`${base}/notifications/seen`).send({ keys: 'nope' }).expect(400);
  });

  it('emails the digest to opted-in members only, and only when there is something to report', async () => {
    const owner = await t.register('digest-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const staff = await t.register('digest-staff');
    const other = await t.register('digest-other');
    await api.post(`${base}/members`).send({ email: staff.email, role: 'staff' }).expect(201);
    await api.post(`${base}/members`).send({ email: other.email, role: 'pharmacist' }).expect(201);
    const digest = async () => (await api.post(`${base}/jobs/run`).expect(200)).body.find((r: { job: string }) => r.job === 'email_digest');

    // Staff opts in themselves (not owner-only); the pharmacist stays out.
    await t.api(staff.token).put(`${base}/email-digest`).send({ emailDigest: true }).expect(200, { emailDigest: true });
    await t.api(staff.token).put(`${base}/email-digest`).send({ emailDigest: 'yes' }).expect(400);
    const me = (await t.api(staff.token).get('/auth/me').expect(200)).body;
    expect(me.pharmacies.find((p: { id: string }) => p.id === owner.pharmacyId).emailDigest).toBe(true);

    expect(await digest()).toMatchObject({ status: 'ok', counts: { optedIn: 1, sent: 0 } }); // nothing to report

    await api.post(`${base}/medicines`).send({ name: 'Digest out', sellingPrice: 5 }).expect(201); // out of stock: critical
    expect(await digest()).toMatchObject({ status: 'ok', counts: { optedIn: 1, sent: 1 } });
  });
});
