import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Transactions, type Tx } from '../db/db.module.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import {
  InventoryRepository,
  type Batch,
  type MovementCategory,
  type MovementFilters,
  type MovementType,
} from './inventory.repository.js';

/** Quantities are numeric(10,2): keep JS float sums (0.1 + 0.2) on two decimals. */
const round2 = (n: number) => Math.round(n * 100) / 100;

// Required sign of the quantity per movement type (0 = either, but not zero).
const SIGN: Record<MovementType, 1 | -1 | 0> = {
  receive: 1,
  sale: -1,
  return: 0, // - back to the supplier, + back from a voided sale
  expire: -1,
  adjust: 0,
  transfer: 0, // - out of the sending pharmacy at ship, + into the receiving one at receive
};

export type MoveInput = {
  pharmacyId: string;
  batchId: string;
  type: MovementType;
  quantity: number; // signed: + into stock, - out of stock
  reason?: string;
  category?: MovementCategory;
  userId?: string;
  saleId?: string;
  stockCountId?: string;
  transferId?: string;
  /** Take out at most what the batch holds instead of refusing (stock counts). */
  clampToStock?: boolean;
};

export type Allocation = { batchId: string; quantity: number };

/** First expiry, first out. Splits `qty` across batches; null if they don't hold enough. */
export function fefo(
  candidates: Pick<Batch, 'id' | 'quantity' | 'expiryDate'>[],
  qty: number,
): Allocation[] | null {
  const sorted = [...candidates].sort((a, b) =>
    a.expiryDate.localeCompare(b.expiryDate),
  );
  const picks: Allocation[] = [];
  let left = round2(qty);
  for (const b of sorted) {
    if (left <= 0) break;
    const take = round2(Math.min(b.quantity, left));
    if (take <= 0) continue;
    picks.push({ batchId: b.id, quantity: take });
    left = round2(left - take);
  }
  return left > 0 ? null : picks;
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly inventory: InventoryRepository,
    private readonly transactions: Transactions,
    private readonly pharmacies: PharmaciesService,
    private readonly audit: AuditService,
  ) {}

  /** A movement + its audit entry in one transaction. */
  private moveAudited(input: MoveInput, action: string, after: object = {}) {
    return this.transactions.run(async (tx) => {
      const result = await this.move(input, tx);
      await this.audit.record(
        {
          pharmacyId: input.pharmacyId,
          userId: input.userId ?? null,
          action,
          entity: 'batch',
          entityId: input.batchId,
          before: { quantity: result.batch.quantity - (result.movement?.quantity ?? 0) },
          after: { quantity: result.batch.quantity, change: result.movement?.quantity ?? 0, category: input.category ?? null, reason: input.reason ?? null, ...after },
        },
        tx,
      );
      return result;
    });
  }

  /**
   * The only way stock changes. Locks the batch row, refuses to go below 0, and writes the
   * new quantity and the movement in one transaction. Pass `tx` to join a caller's (e.g. a sale).
   */
  async move(input: MoveInput, tx?: Tx) {
    let quantity = round2(input.quantity);
    const sign = SIGN[input.type];
    if (quantity === 0 || (sign !== 0 && Math.sign(quantity) !== sign)) {
      throw new BadRequestException(
        `Invalid quantity ${quantity} for a ${input.type} movement`,
      );
    }
    return this.transactions.run(async (t) => {
      const batch = await this.inventory.lockBatch(
        input.pharmacyId,
        input.batchId,
        t,
      );
      if (!batch) throw new NotFoundException('Batch not found');
      if (input.clampToStock) quantity = Math.max(quantity, -batch.quantity);
      if (quantity === 0) return { batch, movement: null }; // clamped to nothing
      const newQuantity = round2(batch.quantity + quantity);
      if (newQuantity < 0) {
        throw new ConflictException(
          `Only ${batch.quantity} in stock for batch ${batch.batchNumber}`,
        );
      }
      const updated = await this.inventory.setQuantity(
        batch.id,
        newQuantity,
        t,
      );
      const { note, ...movement } = await this.inventory.insertMovement(
        {
          batchId: batch.id,
          type: input.type,
          quantity,
          note: input.reason,
          category: input.category,
          userId: input.userId,
          saleId: input.saleId,
          stockCountId: input.stockCountId,
          transferId: input.transferId,
        },
        t,
      );
      return { batch: updated, movement: { ...movement, reason: note } }; // API calls the note column `reason`
    }, tx);
  }

  /** Creates the batch (or adds to an existing one with the same number and expiry) + a receive movement. */
  async receive(
    pharmacyId: string,
    medicineId: string,
    data: {
      batchNumber: string;
      expiryDate: string;
      quantity: number;
      unitCost?: number;
      location?: string;
      reason?: string;
      transferId?: string; // phase 15: the receiving half of a transfer (a `transfer` movement, not `receive`)
    },
    userId: string,
    outer?: Tx,
  ) {
    if (data.expiryDate < (await this.pharmacies.today(pharmacyId))) {
      throw new BadRequestException('Cannot receive an already-expired batch');
    }
    return this.transactions.run(async (tx) => {
      if (!(await this.inventory.findMedicine(pharmacyId, medicineId, tx))) {
        throw new NotFoundException('Medicine not found');
      }
      const batch =
        (await this.inventory.createBatch(
          {
            medicineId,
            batchNumber: data.batchNumber,
            expiryDate: data.expiryDate,
            unitCost: data.unitCost?.toString(),
            location: data.location || null,
          },
          tx,
        )) ??
        (await this.inventory.findBatchByNumber(
          medicineId,
          data.batchNumber,
          tx,
        ));
      if (!batch) throw new ConflictException('Batch could not be created');
      if (batch.expiryDate !== data.expiryDate) {
        throw new ConflictException(
          `Batch ${data.batchNumber} already exists with expiry ${batch.expiryDate}`,
        );
      }
      if (batch.recalledAt) {
        throw new ConflictException(`Batch ${data.batchNumber} is recalled`);
      }
      return this.move(
        {
          pharmacyId,
          batchId: batch.id,
          type: data.transferId ? 'transfer' : 'receive',
          quantity: data.quantity,
          reason: data.reason,
          userId,
          transferId: data.transferId,
        },
        tx,
      );
    }, outer);
  }

  /** Breakage or a stock count: signed delta, reason required (enforced by the DTO). */
  adjust(
    pharmacyId: string,
    batchId: string,
    quantity: number,
    reason: string,
    userId: string,
  ) {
    return this.moveAudited(
      { pharmacyId, batchId, type: 'adjust', quantity, reason, userId },
      'stock.adjust',
    );
  }

  returnToSupplier(
    pharmacyId: string,
    batchId: string,
    quantity: number,
    reason: string | undefined,
    userId: string,
  ) {
    return this.move({
      pharmacyId,
      batchId,
      type: 'return',
      quantity: -quantity,
      reason,
      userId,
    });
  }

  /** A loss with a category: `expire` movement for expired stock, `adjust` for the rest. */
  writeOff(
    pharmacyId: string,
    batchId: string,
    data: { quantity: number; category: MovementCategory; note?: string },
    userId: string,
  ) {
    return this.moveAudited(
      {
        pharmacyId,
        batchId,
        type: data.category === 'expired' ? 'expire' : 'adjust',
        quantity: -data.quantity,
        category: data.category,
        reason: data.note,
        userId,
      },
      'stock.write_off',
    );
  }

  /** Every expired batch with stock (or only `batchIds`) to 0, in one transaction. */
  writeOffExpired(pharmacyId: string, batchIds: string[] | undefined, userId: string) {
    return this.transactions.run(async (tx) => {
      const expired = await this.inventory.lockExpiredBatches(pharmacyId, batchIds, tx);
      let units = 0;
      let value = 0;
      let uncosted = 0; // batches without a unit cost: their loss has no value
      for (const b of expired) {
        await this.move(
          { pharmacyId, batchId: b.id, type: 'expire', quantity: -b.quantity, category: 'expired', userId },
          tx,
        );
        units += b.quantity;
        if (b.unitCost === null) uncosted++;
        else value += b.quantity * Number(b.unitCost);
      }
      const summary = { batches: expired.length, units: round2(units), value: round2(value), uncosted };
      if (expired.length) {
        await this.audit.record(
          {
            pharmacyId,
            userId,
            action: 'stock.write_off_expired',
            entity: 'batch',
            after: { ...summary, batches: expired.map((b) => ({ id: b.id, batchNumber: b.batchNumber, quantity: b.quantity })) },
          },
          tx,
        );
      }
      return summary;
    });
  }

  recall(pharmacyId: string, batchId: string, note: string, userId: string) {
    return this.transactions.run(async (tx) => {
      const batch = this.found(await this.inventory.updateBatch(pharmacyId, batchId, { recalledAt: new Date(), recallNote: note }, tx));
      await this.audit.record(
        { pharmacyId, userId, action: 'stock.recall', entity: 'batch', entityId: batchId, after: { batchNumber: batch.batchNumber, note, quantity: batch.quantity } },
        tx,
      );
      return batch;
    });
  }

  liftRecall(pharmacyId: string, batchId: string, userId: string) {
    return this.transactions.run(async (tx) => {
      const before = await this.inventory.lockBatch(pharmacyId, batchId, tx);
      const batch = this.found(await this.inventory.updateBatch(pharmacyId, batchId, { recalledAt: null, recallNote: null }, tx));
      await this.audit.record(
        {
          pharmacyId,
          userId,
          action: 'stock.recall_lifted',
          entity: 'batch',
          entityId: batchId,
          before: { recallNote: before?.recallNote ?? null, recalledAt: before?.recalledAt ?? null },
          after: { batchNumber: batch.batchNumber },
        },
        tx,
      );
      return batch;
    });
  }

  async setLocation(pharmacyId: string, batchId: string, location: string | null) {
    return this.found(await this.inventory.updateBatch(pharmacyId, batchId, { location: location || null }));
  }

  private found(batch: Batch | undefined) {
    if (!batch) throw new NotFoundException('Batch not found');
    return batch;
  }

  /** Which batches to take `qty` from (FEFO). Locks them; call inside the sale's transaction. */
  allocate(
    pharmacyId: string,
    medicineId: string,
    qty: number,
    tx?: Tx,
  ): Promise<Allocation[]> {
    return this.transactions.run(async (t) => {
      const medicine = await this.inventory.findMedicine(
        pharmacyId,
        medicineId,
        t,
      );
      if (!medicine) throw new NotFoundException('Medicine not found');
      const candidates = await this.inventory.lockUsableBatches(
        pharmacyId,
        medicineId,
        t,
      );
      const picks = fefo(candidates, qty);
      if (!picks) {
        const available = round2(
          candidates.reduce((s, b) => s + b.quantity, 0),
        );
        throw new ConflictException(
          `Only ${available} of ${medicine.name} in stock`,
        );
      }
      return picks;
    }, tx);
  }

  /** For a medicine already checked to belong to the pharmacy. */
  listBatches(medicineId: string) {
    return this.inventory.listBatches(medicineId);
  }

  listMovements(pharmacyId: string, filters: MovementFilters) {
    return this.inventory.listMovements(pharmacyId, filters);
  }

  expiring(pharmacyId: string, days: number) {
    return this.inventory.expiring(pharmacyId, days);
  }

  recalled(pharmacyId: string) {
    return this.inventory.recalled(pharmacyId);
  }
}
