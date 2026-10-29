import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Transactions, type Tx } from '../db/db.module.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import {
  InventoryRepository,
  type Batch,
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
};

export type MoveInput = {
  pharmacyId: string;
  batchId: string;
  type: MovementType;
  quantity: number; // signed: + into stock, - out of stock
  reason?: string;
  userId?: string;
  saleId?: string;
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
  ) {}

  /**
   * The only way stock changes. Locks the batch row, refuses to go below 0, and writes the
   * new quantity and the movement in one transaction. Pass `tx` to join a caller's (e.g. a sale).
   */
  async move(input: MoveInput, tx?: Tx) {
    const quantity = round2(input.quantity);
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
          userId: input.userId,
          saleId: input.saleId,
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
      reason?: string;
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
      return this.move(
        {
          pharmacyId,
          batchId: batch.id,
          type: 'receive',
          quantity: data.quantity,
          reason: data.reason,
          userId,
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
    return this.move({
      pharmacyId,
      batchId,
      type: 'adjust',
      quantity,
      reason,
      userId,
    });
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
}
