import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { isUniqueViolation, Transactions } from '../db/db.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import type { Role } from '../pharmacies/pharmacies.repository.js';
import {
  type Scope,
  StockCountsRepository,
} from './stock-counts.repository.js';

const round2 = (n: number) => Math.round(n * 100) / 100;

type Line = Awaited<ReturnType<StockCountsRepository['lines']>>[number];

export function describeScope(scope: Scope, medicines = 0): string {
  switch (scope.kind) {
    case 'full':
      return 'Full count';
    case 'medicines':
      return `${medicines} medicine${medicines === 1 ? '' : 's'}`;
    case 'location':
      return `Location: ${scope.location.trim()}`;
    case 'stale':
      return `Not counted in ${scope.days} days`;
  }
}

/**
 * Blind count: while the count is open, nobody counting sees what the system expects. Owners and
 * pharmacists see it when they ask for the review. Closed counts show everything.
 */
export function present(lines: Line[], reveal: boolean) {
  return lines.map(({ current, expected, adjusted, unitCost, ...l }) => {
    const shown = l.counted === null ? current : expected; // uncounted: what the system holds now
    const difference = l.counted === null || shown === null ? null : round2(l.counted - shown);
    return reveal
      ? {
          ...l,
          unitCost,
          expected: shown,
          difference,
          differenceValue: difference === null || unitCost === null ? null : round2(difference * unitCost),
          adjusted,
        }
      : l;
  });
}

@Injectable()
export class StockCountsService {
  constructor(
    private readonly counts: StockCountsRepository,
    private readonly inventory: InventoryService,
    private readonly transactions: Transactions,
    private readonly audit: AuditService,
  ) {}

  list(pharmacyId: string) {
    return this.counts.list(pharmacyId);
  }

  async create(pharmacyId: string, scope: Scope, note: string | undefined, userId: string) {
    const batchIds = (await this.counts.scopeBatchIds(pharmacyId, scope)).map((b) => b.id);
    if (!batchIds.length) throw new BadRequestException('No batch with stock in this scope');
    try {
      const count = await this.transactions.run((tx) =>
        this.counts.create(
          {
            pharmacyId,
            scope: describeScope(scope, scope.kind === 'medicines' ? scope.medicineIds.length : 0),
            note,
            createdBy: userId,
          },
          batchIds,
          tx,
        ),
      );
      return count;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('A count is already open: finish or cancel it first');
      throw err;
    }
  }

  /** `review` (owner/pharmacist only) reveals expected quantities and differences on an open count. */
  async get(pharmacyId: string, id: string, role: Role, review: boolean) {
    const count = await this.found(pharmacyId, id);
    const reveal = count.status !== 'open' || (review && role !== 'staff');
    return { ...count, revealed: reveal, lines: present(await this.counts.lines(id), reveal) };
  }

  /** Enter (or with null, clear for a recount) one line's counted quantity. Any member. */
  async count(pharmacyId: string, id: string, lineId: string, counted: number | null, userId: string) {
    await this.open(pharmacyId, id);
    if (!(await this.counts.setCounted(id, lineId, counted, userId))) {
      throw new NotFoundException('Count line not found');
    }
    return { ok: true };
  }

  /**
   * One `adjust` movement per differing line, all in one transaction. Each applies counted − expected
   * (both taken at counting time) to today's quantity, so sales made since are not losses.
   */
  approve(pharmacyId: string, id: string, userId: string) {
    return this.transactions.run(async (tx) => {
      const count = await this.counts.lock(pharmacyId, id, tx);
      if (!count) throw new NotFoundException('Count not found');
      if (count.status !== 'open') throw new ConflictException(`This count is already ${count.status}`);
      const lines = await this.counts.lines(id, tx);
      const missing = lines.filter((l) => l.counted === null).length;
      if (missing) throw new ConflictException(`${missing} line${missing === 1 ? '' : 's'} not counted yet`);

      let adjustedLines = 0;
      for (const l of lines) {
        const diff = round2(l.counted! - l.expected!);
        let applied = 0;
        if (diff !== 0) {
          const { movement } = await this.inventory.move(
            {
              pharmacyId,
              batchId: l.batchId,
              type: 'adjust',
              quantity: diff,
              category: 'count',
              reason: `Stock count: ${count.scope}`,
              userId,
              stockCountId: id,
              clampToStock: true, // stock sold since counting can't go below 0
            },
            tx,
          );
          applied = movement?.quantity ?? 0;
          if (applied) adjustedLines++;
        }
        await this.counts.setAdjusted(l.id, applied, tx);
      }
      await this.counts.close(id, 'approved', userId, tx);
      await this.audit.record(
        {
          pharmacyId,
          userId,
          action: 'count.approve',
          entity: 'stock_count',
          entityId: id,
          after: { scope: count.scope, lines: lines.length, adjustedLines },
        },
        tx,
      );
      return { lines: lines.length, adjustedLines };
    });
  }

  async cancel(pharmacyId: string, id: string, userId: string) {
    const count = await this.open(pharmacyId, id);
    await this.transactions.run(async (tx) => {
      if (!(await this.counts.close(id, 'cancelled', userId, tx))) {
        throw new ConflictException('This count was closed meanwhile'); // e.g. approved by someone else
      }
      await this.audit.record(
        { pharmacyId, userId, action: 'count.cancel', entity: 'stock_count', entityId: id, after: { scope: count.scope } },
        tx,
      );
    });
    return { ok: true };
  }

  private async found(pharmacyId: string, id: string) {
    const count = await this.counts.find(pharmacyId, id);
    if (!count) throw new NotFoundException('Count not found');
    return count;
  }

  private async open(pharmacyId: string, id: string) {
    const count = await this.found(pharmacyId, id);
    if (count.status !== 'open') throw new ConflictException(`This count is already ${count.status}`);
    return count;
  }
}
