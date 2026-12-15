import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createTestApp } from './helpers.js';

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const yesterday = isoDate(Date.now() - 86_400_000);

// Stand-in for ml-service: records each request, answers with whatever `reply` says.
type Reply = { status: number; body?: unknown; delayMs?: number };
let reply: Reply;
const requests: {
  apiKey?: string;
  body: { history: { date: string; units: number }[]; horizons: number[] };
}[] = [];
const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
  });

describe('Forecasting (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let ml: Server;

  beforeAll(async () => {
    ml = createServer(async (req, res) => {
      requests.push({
        apiKey: req.headers['x-api-key'] as string,
        body: JSON.parse(await readBody(req)),
      });
      setTimeout(() => {
        res.writeHead(reply.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(reply.body ?? {}));
      }, reply.delayMs ?? 0);
    });
    await new Promise<void>((r) => ml.listen(0, '127.0.0.1', r));
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${(ml.address() as AddressInfo).port}`;
    process.env.ML_API_KEY = 'test-key';
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
    ml.close();
  });

  it('saves a forecast, serves it on GET, and keeps it (stale) when ml-service fails', async () => {
    const owner = await t.register('fc-owner');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const med = (
      await api
        .post(`${base}/medicines`)
        .send({ name: 'Paracetamol', atcCode: 'N02BE', sellingPrice: 2 })
        .expect(201)
    ).body;
    const url = `${base}/medicines/${med.id}/forecast`;

    // Nothing yet; no sales -> not_enough_history without calling ml-service.
    expect((await api.get(url).expect(200)).body).toEqual({
      forecast: null,
      stale: false,
      error: null,
    });
    expect((await api.post(url).expect(200)).body).toEqual({
      forecast: null,
      stale: true,
      error: 'not_enough_history',
    });
    expect(requests).toHaveLength(0);

    // 10 days ago: 3.5 units (imported history). Yesterday had none.
    const tenDaysAgo = isoDate(Date.now() - 10 * 86_400_000);
    await api
      .post(`${base}/sales/import?dryRun=false`)
      .attach(
        'file',
        Buffer.from(`date,medicine,quantity\n${tenDaysAgo},N02BE,3.5\n`),
        'h.csv',
      )
      .expect(201);

    reply = {
      status: 200,
      body: {
        model_version: 'v-test',
        history_end: yesterday,
        forecasts: [
          { horizon: 7, units: 10.123, method: 'model' },
          { horizon: 14, units: 20, method: 'model' },
          { horizon: 30, units: 40, method: 'baseline' },
        ],
      },
    };
    const ok = (await api.post(url).expect(200)).body;
    expect(ok).toMatchObject({
      stale: false,
      error: null,
      forecast: {
        modelVersion: 'v-test',
        historyEnd: yesterday,
        horizons: [
          { horizon: 7, units: 10.12, method: 'model' },
          { horizon: 14, units: 20, method: 'model' },
          { horizon: 30, units: 40, method: 'baseline' },
        ],
      },
    });
    expect(requests.at(-1)).toEqual({
      apiKey: 'test-key',
      body: {
        horizons: [7, 14, 30],
        history: [
          { date: tenDaysAgo, units: 3.5 },
          { date: yesterday, units: 0 },
        ],
      },
    });
    expect((await api.get(url).expect(200)).body).toEqual(ok);

    // Failures keep the saved forecast and never 500.
    reply = { status: 500 };
    expect((await api.post(url).expect(200)).body).toEqual({
      ...ok,
      stale: true,
      error: 'unavailable',
    });
    reply = { status: 200, body: { forecasts: 'not a list' } }; // ml-service answers garbage
    expect((await api.post(url).expect(200)).body).toEqual({
      ...ok,
      stale: true,
      error: 'unavailable',
    });
    reply = {
      status: 422,
      body: { detail: 'Need at least 7 days of history' },
    };
    expect((await api.post(url).expect(200)).body).toMatchObject({
      stale: true,
      error: 'not_enough_history',
      forecast: ok.forecast,
    });
    reply = { status: 200, delayMs: 6_000 };
    expect((await api.post(url).expect(200)).body).toMatchObject({
      stale: true,
      error: 'unavailable',
    });

    const saved = process.env.ML_SERVICE_URL;
    process.env.ML_SERVICE_URL = 'http://127.0.0.1:1'; // nothing listens there
    expect((await api.post(url).expect(200)).body).toMatchObject({
      stale: true,
      error: 'unavailable',
      forecast: ok.forecast,
    });
    process.env.ML_SERVICE_URL = saved;

    // Another pharmacy can't see it.
    const other = await t.register('fc-other');
    await t
      .api(other.token)
      .get(`/pharmacies/${other.pharmacyId}/medicines/${med.id}/forecast`)
      .expect(404);
  }, 20_000);
});
