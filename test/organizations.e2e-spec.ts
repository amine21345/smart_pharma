import { eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../src/db/db.module.js';
import { batches, forecasts, stockMovements } from '../src/db/schema.js';
import { createTestApp } from './helpers.js';

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

describe('Organizations, transfers & group orders (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => (t = await createTestApp()));
  afterAll(() => t.close());

  it('scopes the org, transfers stock between its pharmacies only, and receives a group order into two pharmacies', async () => {
    const db = t.app.get<Db>(DB);
    const a = await t.register('org-a'); // owns pharmacy A, becomes owner of B too
    const b = await t.register('org-b');
    const outsider = await t.register('org-outsider');
    const viewer = await t.register('org-viewer');
    const api = t.api(a.token);
    const A = `/pharmacies/${a.pharmacyId}`;
    const B = `/pharmacies/${b.pharmacyId}`;
    await t.api(b.token).post(`${B}/members`).send({ email: a.email, role: 'owner' }).expect(201);

    // Organization: creator is org_admin; only your own pharmacies can join
    const org = (await api.post('/organizations').send({ name: 'E2E Group' }).expect(201)).body;
    expect(org).toMatchObject({ name: 'E2E Group', role: 'org_admin' });
    const O = `/organizations/${org.id}`;
    await api.post(`${O}/pharmacies`).send({ pharmacyId: a.pharmacyId }).expect(201);
    await api.post(`${O}/pharmacies`).send({ pharmacyId: b.pharmacyId }).expect(201);
    await api.post(`${O}/pharmacies`).send({ pharmacyId: outsider.pharmacyId }).expect(403); // not A's pharmacy
    await api.post(`${O}/members`).send({ email: viewer.email, role: 'org_viewer' }).expect(201);
    await api.post(`${O}/members`).send({ email: viewer.email, role: 'org_admin' }).expect(409);
    expect((await api.get('/organizations').expect(200)).body).toEqual([expect.objectContaining({ id: org.id, role: 'org_admin', pharmacies: 2 })]);

    // Non-member: 403 everywhere in the org
    const out = t.api(outsider.token);
    await out.get(O).expect(403);
    await out.get(`${O}/dashboard`).expect(403);
    await out.post(`${O}/members`).send({ email: outsider.email, role: 'org_admin' }).expect(403);
    await out.get('/organizations/not-a-uuid').expect(403);

    // org_viewer reads every location, but can't act (and has no pharmacy role)
    const view = t.api(viewer.token);
    const dash = (await view.get(`${O}/dashboard`).expect(200)).body;
    expect(dash.locations.map((l: { id: string }) => l.id).sort()).toEqual([a.pharmacyId, b.pharmacyId].sort());
    expect(dash.locations[0]).toMatchObject({ stats: expect.objectContaining({ unitsInStock: 0 }), alerts: expect.any(Object) });
    await view.post(`${O}/members`).send({ email: outsider.email, role: 'org_viewer' }).expect(403);
    await view.post(`${O}/pharmacies`).send({ pharmacyId: viewer.pharmacyId }).expect(403);
    await view.delete(`${O}/pharmacies/${b.pharmacyId}`).expect(403);
    await view.post(`${O}/group-orders`).send({ leadPharmacyId: a.pharmacyId, purchaseOrderIds: [a.pharmacyId] }).expect(403);
    await view.get(`${A}/transfers`).expect(403);

    // Same medicine in both (matched by name)
    const medA = (await api.post(`${A}/medicines`).send({ name: 'Para 500' }).expect(201)).body;
    const medB = (await api.post(`${B}/medicines`).send({ name: 'para 500' }).expect(201)).body;
    const expiry = inDays(200);
    await api.post(`${A}/medicines/${medA.id}/batches`).send({ batchNumber: 'LOT1', expiryDate: expiry, quantity: 100, unitCost: 2.5 }).expect(201);

    // Transfer: requested by B -> shipped by A -> received by B
    const tr = (await api.post(`${B}/transfers`).send({ fromPharmacyId: a.pharmacyId, medicineId: medB.id, quantity: 8 }).expect(201)).body;
    expect(tr).toMatchObject({ status: 'requested', fromMedicineId: medA.id, toMedicineId: medB.id });
    await api.post(`${B}/transfers/${tr.id}/ship`).send({}).expect(404); // B is not the sender
    await api.post(`${B}/transfers/${tr.id}/receive`).expect(409); // not shipped yet
    expect((await api.post(`${A}/transfers/${tr.id}/ship`).send({}).expect(200)).body).toMatchObject({ status: 'shipped', batchNumber: 'LOT1', expiryDate: expiry });
    await api.post(`${A}/transfers/${tr.id}/cancel`).expect(409); // only requested ones
    expect((await api.post(`${B}/transfers/${tr.id}/receive`).expect(200)).body).toMatchObject({ status: 'received' });
    await api.post(`${B}/transfers/${tr.id}/receive`).expect(409);
    expect((await api.get(`${B}/transfers`).expect(200)).body).toEqual([expect.objectContaining({ id: tr.id, status: 'received', fromPharmacyName: 'org-a Pharmacy' })]);

    // Both batches = the sum of their movements; same number, expiry and cost on both sides
    const rows = await db
      .select({
        medicineId: batches.medicineId,
        batchNumber: batches.batchNumber,
        expiryDate: batches.expiryDate,
        unitCost: batches.unitCost,
        quantity: batches.quantity,
        moved: sql<number>`(select sum(sm.quantity) from stock_movements sm where sm.batch_id = batches.id)`.mapWith(Number),
      })
      .from(batches)
      .where(sql`${batches.medicineId} in (${medA.id}, ${medB.id})`);
    const byMed = Object.fromEntries(rows.map((r) => [r.medicineId, r]));
    expect(byMed[medA.id]).toMatchObject({ batchNumber: 'LOT1', quantity: 92, moved: 92 });
    expect(byMed[medB.id]).toMatchObject({ batchNumber: 'LOT1', expiryDate: expiry, unitCost: '2.50', quantity: 8, moved: 8 });
    const pair = await db.select().from(stockMovements).where(eq(stockMovements.transferId, tr.id));
    expect(pair.map((m) => [m.type, m.quantity]).sort()).toEqual([['transfer', -8], ['transfer', 8]]);

    // Audit trail in both pharmacies: request, ship, receive
    for (const p of [A, B]) {
      const audit = (await api.get(`${p}/audit?entity=transfer`).expect(200)).body;
      expect(audit.items.map((i: { action: string }) => i.action).sort()).toEqual(['transfer.receive', 'transfer.request', 'transfer.ship']);
    }

    // A pharmacy of another organization: refused
    const org2 = (await out.post('/organizations').send({ name: 'Other Group' }).expect(201)).body;
    await out.post(`/organizations/${org2.id}/pharmacies`).send({ pharmacyId: outsider.pharmacyId }).expect(201);
    const medC = (await out.post(`/pharmacies/${outsider.pharmacyId}/medicines`).send({ name: 'Para 500' }).expect(201)).body;
    await api.post(`${B}/transfers`).send({ fromPharmacyId: outsider.pharmacyId, medicineId: medB.id, quantity: 1 }).expect(403);
    await out.post(`/pharmacies/${outsider.pharmacyId}/transfers`).send({ fromPharmacyId: a.pharmacyId, medicineId: medC.id, quantity: 1 }).expect(403);
    await api.post(`${O}/pharmacies`).send({ pharmacyId: outsider.pharmacyId }).expect(403);

    // Replenishment in B suggests the transfer from A (surplus) before ordering (one generatedAt = one forecast run)
    const generatedAt = new Date();
    await db.insert(forecasts).values(
      [medA.id, medB.id].flatMap((medicineId) =>
        [7, 14, 30].map((h) => ({ medicineId, horizonDays: h, predictedUnits: h, method: 'model' as const, historyEndDate: inDays(-1), generatedAt })),
      ),
    );
    const rowB = (await api.get(`${B}/replenishment`).expect(200)).body.find((r: { medicineId: string }) => r.medicineId === medB.id);
    expect(rowB).toMatchObject({
      targetStock: 10.5,
      usableStock: 8,
      transfer: { fromPharmacyId: a.pharmacyId, fromMedicineId: medA.id, quantity: 3, surplus: 81, reason: 'surplus', orderWithoutTransfer: 3 },
      suggestedQuantity: 0,
    });
    const tr2 = (await api.post(`${B}/transfers`).send({ fromPharmacyId: a.pharmacyId, medicineId: medB.id, quantity: 3 }).expect(201)).body;
    expect((await api.get(`${B}/replenishment`).expect(200)).body.find((r: { medicineId: string }) => r.medicineId === medB.id)).toMatchObject({
      incomingTransfers: 3,
      transfer: null,
      suggestedQuantity: 0,
    });
    await api.delete(`${O}/pharmacies/${b.pharmacyId}`).expect(409); // open transfer
    await api.post(`${A}/transfers/${tr2.id}/cancel`).expect(200);

    // Group purchasing: drafts of A and B -> one group order held by A, received into both pharmacies
    const draftA = (await api.post(`${A}/replenishment/accept`).send({ items: [{ medicineId: medA.id, quantity: 5 }] }).expect(200)).body;
    const draftB = (await api.post(`${B}/replenishment/accept`).send({ items: [{ medicineId: medB.id, quantity: 4 }] }).expect(200)).body;
    expect((await api.get(`${O}/dashboard`).expect(200)).body.drafts.map((d: { id: string }) => d.id).sort()).toEqual([draftA.id, draftB.id].sort());
    await api.post(`${O}/group-orders`).send({ leadPharmacyId: outsider.pharmacyId, purchaseOrderIds: [draftA.id] }).expect(404);
    const group = (await api.post(`${O}/group-orders`).send({ leadPharmacyId: a.pharmacyId, purchaseOrderIds: [draftA.id, draftB.id] }).expect(201)).body;
    expect(group).toMatchObject({ status: 'draft', organizationId: org.id, itemCount: 2, totalUnits: 9 });
    expect(group.items.map((i: { pharmacyId: string; quantity: number }) => [i.pharmacyId, i.quantity]).sort()).toEqual(
      [[a.pharmacyId, 5], [b.pharmacyId, 4]].sort(),
    );
    await api.get(`${B}/purchase-orders/${draftB.id}`).expect(404); // merged away
    expect((await api.get(`${B}/replenishment`).expect(200)).body.find((r: { medicineId: string }) => r.medicineId === medB.id).onOrder).toBe(4);
    // accepting in A doesn't land in the group order
    const plain = (await api.post(`${A}/replenishment/accept`).send({ items: [{ medicineId: medA.id, quantity: 1 }] }).expect(200)).body;
    expect(plain.id).not.toBe(group.id);

    await api.post(`${A}/purchase-orders/${group.id}/send`).expect(200);
    // B can't leave while the group order still delivers to it (else receiving would write into a foreign pharmacy)
    expect((await api.delete(`${O}/pharmacies/${b.pharmacyId}`).expect(409)).body.message).toMatch(/group orders/);
    // nor can the lead (it would then receive into B from outside the org)
    expect((await api.delete(`${O}/pharmacies/${a.pharmacyId}`).expect(409)).body.message).toMatch(/group orders/);
    const lot =(p: string) => (p === a.pharmacyId ? 'G-A' : 'G-B');
    const received = (
      await api
        .post(`${A}/purchase-orders/${group.id}/receive`)
        .send({ items: group.items.map((i: { id: string; pharmacyId: string; quantity: number }) => ({ itemId: i.id, batchNumber: lot(i.pharmacyId), expiryDate: inDays(300), quantity: i.quantity })) })
        .expect(200)
    ).body;
    expect(received.status).toBe('received');
    const newBatches = await db.select().from(batches).where(sql`${batches.batchNumber} in ('G-A', 'G-B')`);
    expect(Object.fromEntries(newBatches.map((x) => [x.batchNumber, [x.medicineId, x.quantity]]))).toEqual({ 'G-A': [medA.id, 5], 'G-B': [medB.id, 4] });
    const groups = (await view.get(`${O}/dashboard`).expect(200)).body.groupOrders;
    expect(groups).toEqual([
      expect.objectContaining({ id: group.id, status: 'received', leadPharmacyName: 'org-a Pharmacy', split: expect.arrayContaining([expect.objectContaining({ pharmacyId: b.pharmacyId, units: 4 })]) }),
    ]);
    expect((await api.get(`${B}/audit?action=order.receive`).expect(200)).body.items).toHaveLength(1);
  });
});
