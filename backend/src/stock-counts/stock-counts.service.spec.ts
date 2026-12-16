import type { AuditService } from '../audit/audit.service.js';
import type { Transactions } from '../db/db.module.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { StockCountsRepository } from './stock-counts.repository.js';
import { describeScope, present, StockCountsService } from './stock-counts.service.js';

const line = (o: Partial<Parameters<typeof present>[0][number]>) => ({
  id: 'l1',
  batchId: 'b1',
  batchNumber: 'B1',
  expiryDate: '2027-01-01',
  location: null,
  unitCost: 2,
  current: 10,
  recalled: false,
  medicineId: 'm1',
  medicineName: 'Paracetamol',
  gtin: null,
  expected: null,
  counted: null,
  countedAt: null,
  countedBy: null,
  adjusted: null,
  ...o,
});

describe('present', () => {
  it('hides expected quantities while counting (blind)', () => {
    const [l] = present([line({ counted: 8, expected: 10 })], false);
    expect(l).not.toHaveProperty('expected');
    expect(l).not.toHaveProperty('current');
    expect(l).not.toHaveProperty('difference');
    expect(l.counted).toBe(8);
  });

  it('on review: counted lines vs their snapshot, uncounted ones vs live stock', () => {
    const [counted, uncounted] = present(
      [line({ counted: 7, expected: 10, current: 4 }), line({ id: 'l2', current: 5 })],
      true,
    );
    expect(counted).toMatchObject({ expected: 10, difference: -3, differenceValue: -6 });
    expect(uncounted).toMatchObject({ expected: 5, difference: null });
  });
});

describe('describeScope', () => {
  it('names the scope', () => {
    expect(describeScope({ kind: 'medicines', medicineIds: ['a'] }, 1)).toBe('1 medicine');
    expect(describeScope({ kind: 'location', location: ' Fridge ' })).toBe('Location: Fridge');
  });
});

describe('StockCountsService.approve', () => {
  const setup = (lines: ReturnType<typeof line>[]) => {
    const moves: unknown[] = [];
    const adjusted: Record<string, number> = {};
    const repo = {
      lock: async () => ({ id: 'c1', status: 'open', scope: 'Full count' }),
      lines: async () => lines,
      setAdjusted: async (id: string, n: number) => {
        adjusted[id] = n;
      },
      close: async () => true,
    } as unknown as StockCountsRepository;
    const inventory = {
      move: async (input: { quantity: number }) => {
        moves.push(input);
        return { movement: { quantity: input.quantity } };
      },
    } as unknown as InventoryService;
    const tx = { run: (fn: (t: unknown) => unknown) => fn({}) } as unknown as Transactions;
    const audit = { record: async () => undefined } as unknown as AuditService;
    return { service: new StockCountsService(repo, inventory, tx, audit), moves, adjusted };
  };

  it('refuses while lines are uncounted', async () => {
    const { service } = setup([line({ counted: 3, expected: 3 }), line({ id: 'l2' })]);
    await expect(service.approve('p', 'c1', 'u')).rejects.toThrow('1 line not counted yet');
  });

  it('adjusts only differing lines, by counted − expected, clamped to stock', async () => {
    const { service, moves, adjusted } = setup([
      line({ id: 'same', counted: 5, expected: 5 }),
      line({ id: 'loss', batchId: 'b2', counted: 3, expected: 5.5 }),
    ]);
    expect(await service.approve('p', 'c1', 'u')).toEqual({ lines: 2, adjustedLines: 1 });
    expect(moves).toEqual([
      expect.objectContaining({ batchId: 'b2', type: 'adjust', quantity: -2.5, category: 'count', clampToStock: true, stockCountId: 'c1' }),
    ]);
    expect(adjusted).toEqual({ same: 0, loss: -2.5 });
  });
});
