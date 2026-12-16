import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { AuditService } from '../audit/audit.service.js';
import type { Transactions } from '../db/db.module.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import type { Transfer, TransfersRepository } from './transfers.repository.js';
import { TransfersService } from './transfers.service.js';

const transfer = (over: Partial<Transfer> = {}) =>
  ({ id: 't1', fromPharmacyId: 'a', toPharmacyId: 'b', fromMedicineId: 'ma', toMedicineId: 'mb', quantity: 5, status: 'requested', batchNumber: null, expiryDate: null, unitCost: null, ...over }) as Transfer;

function setup(t: Transfer, orgs: Record<string, string | null> = { a: 'o1', b: 'o1', c: 'o2' }) {
  const moves: unknown[] = [];
  const receives: unknown[] = [];
  const audits: { pharmacyId: string; action: string }[] = [];
  const updates: unknown[] = [];
  const service = new TransfersService(
    {
      lock: async () => t,
      update: async (_: string, data: unknown) => void updates.push(data),
      shippableBatches: async () => [{ id: 'batch-a', batchNumber: 'L1', expiryDate: '2030-01-01', unitCost: '2.50', quantity: 9 }],
      findMedicine: async () => ({ id: 'mb', name: 'Para', gtin: null }),
      medicines: async () => [{ id: 'ma', name: 'PARA', gtin: null }],
      create: async (data: object) => ({ ...transfer(), ...data }),
    } as unknown as TransfersRepository,
    {
      move: async (input: unknown) => void moves.push(input),
      receive: async (...args: unknown[]) => (receives.push(args), { batch: { id: 'batch-b' } }),
    } as unknown as InventoryService,
    {
      get: async (id: string) => {
        if (!(id in orgs)) throw new Error('not found');
        return { id, name: id.toUpperCase(), organizationId: orgs[id] };
      },
    } as unknown as PharmaciesService,
    { run: (fn: (tx: unknown) => unknown) => fn({}) } as unknown as Transactions,
    { record: async (e: { pharmacyId: string; action: string }) => void audits.push(e) } as unknown as AuditService,
  );
  return { service, moves, receives, audits, updates };
}

describe('TransfersService', () => {
  it('ship takes the quantity out of one batch with a transfer movement and audits both pharmacies', async () => {
    const { service, moves, audits, updates } = setup(transfer());
    await service.ship('a', 't1', undefined, 'u1');
    expect(moves).toEqual([expect.objectContaining({ pharmacyId: 'a', batchId: 'batch-a', type: 'transfer', quantity: -5, transferId: 't1' })]);
    expect(updates[0]).toMatchObject({ status: 'shipped', batchNumber: 'L1', expiryDate: '2030-01-01', unitCost: '2.50' });
    expect(audits.map((a) => [a.pharmacyId, a.action])).toEqual([
      ['a', 'transfer.ship'],
      ['b', 'transfer.ship'],
    ]);
  });

  it('receive puts the same batch number, expiry and cost into the receiving pharmacy', async () => {
    const { service, receives } = setup(transfer({ status: 'shipped', batchNumber: 'L1', expiryDate: '2030-01-01', unitCost: '2.50' }));
    await service.receive('b', 't1', 'u1');
    expect(receives[0]).toEqual([
      'b',
      'mb',
      expect.objectContaining({ batchNumber: 'L1', expiryDate: '2030-01-01', quantity: 5, unitCost: 2.5, transferId: 't1' }),
      'u1',
      {},
    ]);
  });

  it('follows requested -> shipped -> received: no skipping, no going back', async () => {
    await expect(setup(transfer({ status: 'requested' })).service.receive('b', 't1', 'u1')).rejects.toBeInstanceOf(ConflictException);
    await expect(setup(transfer({ status: 'shipped' })).service.ship('a', 't1', undefined, 'u1')).rejects.toBeInstanceOf(ConflictException);
    await expect(setup(transfer({ status: 'shipped' })).service.cancel('a', 't1', 'u1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('only requests between pharmacies of the same organization, matching the medicine by name', async () => {
    const { service } = setup(transfer());
    await expect(service.request('b', { fromPharmacyId: 'c', medicineId: 'mb', quantity: 1 }, 'u1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.request('b', { fromPharmacyId: 'zz', medicineId: 'mb', quantity: 1 }, 'u1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup(transfer(), { a: null, b: null }).service.request('b', { fromPharmacyId: 'a', medicineId: 'mb', quantity: 1 }, 'u1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(await service.request('b', { fromPharmacyId: 'a', medicineId: 'mb', quantity: 3 }, 'u1')).toMatchObject({
      fromPharmacyId: 'a',
      toPharmacyId: 'b',
      fromMedicineId: 'ma',
      toMedicineId: 'mb',
      organizationId: 'o1',
    });
  });
});
