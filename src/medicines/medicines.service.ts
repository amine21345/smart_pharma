import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { isUniqueViolation, Transactions, type Tx } from '../db/db.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import type { Role } from '../pharmacies/pharmacies.repository.js';
import {
  MedicinesRepository,
  type MedicineChanges,
} from './medicines.repository.js';
import { validatePriceImport } from './price-import.js';

export const PAGE_SIZE = 20;
const RECENT_MOVEMENTS = 20;
const RECENT_PRICE_CHANGES = 20;

export type Actor = { userId: string; role: Role };
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Margin per unit, tax excluded: selling price (per pack, tax included) -> per unit net of tax,
 * against the latest batch's unit cost. Null until both a price and a cost exist.
 */
export function unitMargin(
  m: { sellingPrice: number | null; packSize: number; taxRate: number },
  unitCost: number | null,
) {
  if (m.sellingPrice === null || unitCost === null) return null;
  const unitPrice = round4(m.sellingPrice / m.packSize / (1 + m.taxRate / 100));
  const amount = round4(unitPrice - unitCost);
  return {
    unitPrice,
    unitCost,
    amount,
    percent: unitPrice > 0 ? round2((amount / unitPrice) * 100) : null,
  };
}

/** Prices and tax rates are set by owners and pharmacists; staff can still edit the rest. */
function assertCanPrice(
  data: Pick<MedicineChanges, 'sellingPrice' | 'taxRate'>,
  role: Role,
) {
  if (
    role === 'staff' &&
    (data.sellingPrice !== undefined || data.taxRate !== undefined)
  ) {
    throw new ForbiddenException('Only owners and pharmacists can set prices');
  }
}

const conflictOnBarcode = (err: unknown): never => {
  if (isUniqueViolation(err))
    throw new ConflictException('Another medicine already has this barcode');
  throw err;
};

@Injectable()
export class MedicinesService {
  constructor(
    private readonly medicines: MedicinesRepository,
    private readonly inventory: InventoryService,
    private readonly transactions: Transactions,
    private readonly audit: AuditService,
  ) {}

  async list(
    pharmacyId: string,
    q: { search?: string; lowStock?: boolean; page: number },
  ) {
    const rows = await this.medicines.list(pharmacyId, {
      search: q.search,
      lowStock: q.lowStock,
      limit: PAGE_SIZE,
      offset: (q.page - 1) * PAGE_SIZE,
    });
    // ponytail: total comes from count(*) over(); a page past the end reports total 0
    const total = rows[0]?.total ?? 0;
    return {
      items: rows.map(({ total: _, ...m }) => m),
      total,
      page: q.page,
      pageSize: PAGE_SIZE,
    };
  }

  /** Details + all batches (with `expired` flag) + recent movements + price history + margin. */
  async get(pharmacyId: string, id: string) {
    const medicine = await this.medicines.findById(pharmacyId, id);
    if (!medicine) throw new NotFoundException('Medicine not found');
    const [batches, movements, priceHistory] = await Promise.all([
      this.inventory.listBatches(id),
      this.inventory.listMovements(pharmacyId, {
        medicineId: id,
        limit: RECENT_MOVEMENTS,
        offset: 0,
      }),
      this.medicines.priceHistory(id, RECENT_PRICE_CHANGES),
    ]);
    const latest = batches
      .filter((b) => b.unitCost !== null)
      .reduce<(typeof batches)[number] | null>(
        (a, b) => (!a || b.receivedAt > a.receivedAt ? b : a),
        null,
      );
    const margin = unitMargin(medicine, latest && Number(latest.unitCost));
    return { ...medicine, batches, movements, priceHistory, margin };
  }

  async create(
    pharmacyId: string,
    data: Required<Pick<MedicineChanges, 'name'>> & MedicineChanges,
    actor: Actor,
  ) {
    assertCanPrice(data, actor.role);
    const medicine = await this.transactions
      .run(async (tx) => {
        const created = await this.medicines.create(
          { ...data, pharmacyId },
          tx,
        );
        if (created.sellingPrice !== null) {
          await this.medicines.insertPriceChange(
            {
              medicineId: created.id,
              newPrice: created.sellingPrice,
              newTaxRate: created.taxRate,
              userId: actor.userId,
            },
            tx,
          );
          await this.audit.record(
            {
              pharmacyId,
              userId: actor.userId,
              action: 'medicine.price',
              entity: 'medicine',
              entityId: created.id,
              before: null,
              after: { name: created.name, sellingPrice: created.sellingPrice, taxRate: created.taxRate },
            },
            tx,
          );
        }
        return created;
      })
      .catch(conflictOnBarcode);
    return { ...medicine, stock: 0, nearestExpiry: null };
  }

  async update(
    pharmacyId: string,
    id: string,
    data: MedicineChanges,
    actor: Actor,
  ) {
    if (Object.keys(data).length > 0) {
      await this.transactions
        .run((tx) => this.applyChanges(pharmacyId, id, data, actor, tx))
        .catch(conflictOnBarcode);
    }
    return this.get(pharmacyId, id);
  }

  /** Bulk price update from CSV. Dry run (default) only validates; a commit applies every row or none. */
  async importPrices(
    pharmacyId: string,
    csv: string,
    dryRun: boolean,
    actor: Actor,
  ) {
    const { valid, rows, errors } = validatePriceImport(
      csv,
      await this.medicines.priceKeys(pharmacyId),
    );
    if (dryRun) return { valid, errors };
    if (errors.length)
      throw new BadRequestException({ message: 'CSV has errors', errors });
    await this.transactions.run(async (tx) => {
      for (const { medicineId, sellingPrice, taxRate } of rows) {
        await this.applyChanges(
          pharmacyId,
          medicineId,
          { sellingPrice, ...(taxRate !== undefined && { taxRate }) },
          actor,
          tx,
        );
      }
    });
    return { updated: rows.length };
  }

  /** Hard delete when unused; soft delete (hidden, history kept) once it has batches or sales. */
  remove(pharmacyId: string, id: string, userId: string) {
    return this.transactions.run(async (tx) => {
      const medicine = await this.medicines.findById(pharmacyId, id, tx);
      if (!medicine) throw new NotFoundException('Medicine not found');
      const soft = await this.medicines.hasHistory(id, tx);
      await (soft
        ? this.medicines.softDelete(id, tx)
        : this.medicines.hardDelete(id, tx));
      await this.audit.record(
        {
          pharmacyId,
          userId,
          action: 'medicine.delete',
          entity: 'medicine',
          entityId: id,
          before: { name: medicine.name, gtin: medicine.gtin, sellingPrice: medicine.sellingPrice },
          after: { deleted: soft ? 'soft' : 'hard' },
        },
        tx,
      );
      return { deleted: soft ? 'soft' : 'hard' };
    });
  }

  /**
   * Updates the medicine; when price or tax actually changed, checks the role and records the
   * change in the same transaction. Re-sending the current price (an edit form does) is fine for staff.
   */
  private async applyChanges(
    pharmacyId: string,
    id: string,
    data: MedicineChanges,
    actor: Actor,
    tx: Tx,
  ) {
    const before = await this.medicines.lockPrice(pharmacyId, id, tx);
    if (!before) throw new NotFoundException('Medicine not found');
    const after = await this.medicines.update(pharmacyId, id, data, tx);
    if (
      after.sellingPrice !== before.sellingPrice ||
      after.taxRate !== before.taxRate
    ) {
      assertCanPrice(after, actor.role);
      await this.medicines.insertPriceChange(
        {
          medicineId: id,
          oldPrice: before.sellingPrice,
          newPrice: after.sellingPrice,
          oldTaxRate: before.taxRate,
          newTaxRate: after.taxRate,
          userId: actor.userId,
        },
        tx,
      );
      await this.audit.record(
        {
          pharmacyId,
          userId: actor.userId,
          action: 'medicine.price',
          entity: 'medicine',
          entityId: id,
          before: { sellingPrice: before.sellingPrice, taxRate: before.taxRate },
          after: { name: after.name, sellingPrice: after.sellingPrice, taxRate: after.taxRate },
        },
        tx,
      );
    }
  }
}
