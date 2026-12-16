import type { AuditService } from '../audit/audit.service.js';
import type { Transactions, Tx } from '../db/db.module.js';
import type { UsersService } from '../users/users.service.js';
import type { PharmaciesRepository } from './pharmacies.repository.js';
import { PharmaciesService } from './pharmacies.service.js';

describe('PharmaciesService.createWithOwner', () => {
  const newTx = { id: 'new-tx' } as unknown as Tx;
  const outerTx = { id: 'outer-tx' } as unknown as Tx;

  const setup = () => {
    const repo = {
      create: vi.fn().mockResolvedValue({ id: 'p1', name: 'Demo' }),
      addMember: vi.fn().mockResolvedValue(undefined),
    };
    const transactions = {
      run: vi.fn((fn: (tx: Tx) => Promise<unknown>, outer?: Tx) => fn(outer ?? newTx)),
    };
    const service = new PharmaciesService(
      repo as unknown as PharmaciesRepository,
      transactions as unknown as Transactions,
      {} as UsersService,
      {} as AuditService,
    );
    return { repo, service };
  };

  it('creates the pharmacy and owner membership in the same transaction', async () => {
    const { repo, service } = setup();
    await expect(service.createWithOwner('u1', { name: 'Demo' })).resolves.toMatchObject({ id: 'p1' });
    expect(repo.create).toHaveBeenCalledWith({ name: 'Demo' }, newTx);
    expect(repo.addMember).toHaveBeenCalledWith({ pharmacyId: 'p1', userId: 'u1', role: 'owner' }, newTx);
  });

  it("joins the caller's transaction when one is passed", async () => {
    const { repo, service } = setup();
    await service.createWithOwner('u1', { name: 'Demo' }, outerTx);
    expect(repo.create).toHaveBeenCalledWith({ name: 'Demo' }, outerTx);
    expect(repo.addMember).toHaveBeenCalledWith(expect.anything(), outerTx);
  });
});
