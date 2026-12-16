import type { AuditService } from '../audit/audit.service.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Transactions, Tx } from '../db/db.module.js';
import type { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import type {
  Batch,
  InventoryRepository,
  NewMovement,
} from './inventory.repository.js';
import { fefo, InventoryService } from './inventory.service.js';

describe('InventoryService.move', () => {
  // In-memory repository: one batch and its movement ledger.
  const setup = (quantity = 0) => {
    const batch = { id: 'b1', batchNumber: 'L1', quantity } as Batch;
    const movements: NewMovement[] = [];
    const repo = {
      lockBatch: vi.fn(async () => ({ ...batch })),
      setQuantity: vi.fn(async (_id: string, q: number) =>
        Object.assign(batch, { quantity: q }),
      ),
      insertMovement: vi.fn(async (m: NewMovement) => (movements.push(m), m)),
    };
    const transactions = {
      run: vi.fn((fn: (tx: Tx) => Promise<unknown>, outer?: Tx) =>
        fn(outer ?? ({} as Tx)),
      ),
    };
    const service = new InventoryService(
      repo as unknown as InventoryRepository,
      transactions as unknown as Transactions,
      {} as PharmaciesService,
      { record: vi.fn() } as unknown as AuditService,
    );
    const move = (type: NewMovement['type'], q: number) =>
      service.move({ pharmacyId: 'p1', batchId: 'b1', type, quantity: q });
    return { batch, movements, repo, move };
  };

  it('refuses to go below 0 and writes nothing', async () => {
    const { move, repo } = setup(2);
    await expect(move('sale', -3)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.setQuantity).not.toHaveBeenCalled();
    expect(repo.insertMovement).not.toHaveBeenCalled();
  });

  it('keeps batch quantity equal to the sum of its movements (fractional too)', async () => {
    const { move, batch, movements } = setup();
    await move('receive', 10);
    await move('sale', -3);
    await move('adjust', -1);
    await move('sale', -0.1);
    await move('sale', -0.2);
    await move('return', -0.7);

    const sum = movements.reduce((s, m) => s + Number(m.quantity), 0);
    expect(batch.quantity).toBe(5);
    expect(Math.round(sum * 100) / 100).toBe(batch.quantity);
  });

  it('rejects a quantity whose sign does not match the movement type', async () => {
    const { move } = setup(5);
    await expect(move('receive', -1)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(move('sale', 1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(move('adjust', 0)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('fefo', () => {
  const b = (id: string, quantity: number, expiryDate: string) => ({
    id,
    quantity,
    expiryDate,
  });

  it('takes the earliest-expiring batch first, whatever the input order', () => {
    expect(
      fefo([b('late', 10, '2027-06-01'), b('early', 10, '2027-01-01')], 4),
    ).toEqual([{ batchId: 'early', quantity: 4 }]);
  });

  it('splits across batches when the first one runs out', () => {
    expect(
      fefo(
        [
          b('a', 2.5, '2027-01-01'),
          b('b', 0, '2027-02-01'),
          b('c', 10, '2027-03-01'),
        ],
        6,
      ),
    ).toEqual([
      { batchId: 'a', quantity: 2.5 },
      { batchId: 'c', quantity: 3.5 },
    ]);
  });

  it('returns null when the batches do not hold enough', () => {
    expect(fefo([b('a', 1, '2027-01-01')], 2)).toBeNull();
  });
});
