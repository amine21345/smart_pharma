import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createTestApp } from './helpers.js';

describe('Invoice OCR proxy (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let ml: Server;
  let mlUrl: string;
  const seen: { apiKey?: string; body: Buffer }[] = [];

  beforeAll(async () => {
    // Stand-in for ml-service: records the raw file it receives, answers one line.
    ml = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        seen.push({ apiKey: req.headers['x-api-key'] as string, body: Buffer.concat(chunks) });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ lines: [{ name: 'Paracetamol', quantity: 5, confidence: { name: 0.9 }, raw: 'Paracetamol 5' }], warnings: [] }));
      });
    });
    await new Promise<void>((r) => ml.listen(0, '127.0.0.1', r));
    mlUrl = `http://127.0.0.1:${(ml.address() as AddressInfo).port}`;
    process.env.ML_API_KEY = 'test-key';
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
    ml.close();
  });

  it('forwards the file to ml-service, answers 503 when it is down, and is owner/pharmacist only', async () => {
    const owner = await t.register('ocr-owner');
    const staff = await t.register('ocr-staff');
    const base = `/pharmacies/${owner.pharmacyId}`;
    const api = t.api(owner.token);
    const med = (await api.post(`${base}/medicines`).send({ name: 'Paracetamol', sellingPrice: 2 }).expect(201)).body;
    const order = (await api.post(`${base}/replenishment/accept`).send({ items: [{ medicineId: med.id, quantity: 5 }] }).expect(200)).body;
    const url = `${base}/purchase-orders/${order.id}/invoice-extract`;
    const pdf = Buffer.from('%PDF-1.4 fake invoice');

    process.env.ML_SERVICE_URL = mlUrl;
    const ok = await api.post(url).attach('file', pdf, 'invoice.pdf').expect(200);
    expect(ok.body.lines[0]).toMatchObject({ name: 'Paracetamol', quantity: 5 });
    expect(seen).toEqual([{ apiKey: 'test-key', body: pdf }]);

    await api.post(url).expect(400); // no file
    await api.post(url).attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), 'big.pdf').expect(413);
    await api.post(`${base}/purchase-orders/00000000-0000-4000-8000-000000000000/invoice-extract`).attach('file', pdf, 'i.pdf').expect(404);

    process.env.ML_SERVICE_URL = 'http://127.0.0.1:1'; // nothing listens there
    const down = await api.post(url).attach('file', pdf, 'invoice.pdf').expect(503);
    expect(down.body.message).toMatch(/Invoice reading is unavailable/);
    await api.get(`${base}/purchase-orders/${order.id}`).expect(200); // the rest of the app keeps working

    await api.post(`${base}/members`).send({ email: staff.email, role: 'staff' }).expect(201);
    await t.api(staff.token).post(url).attach('file', pdf, 'invoice.pdf').expect(403);
    expect(seen).toHaveLength(1);
  });
});
