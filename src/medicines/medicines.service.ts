import { Injectable, NotFoundException } from '@nestjs/common';
import { Transactions } from '../db/db.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { MedicinesRepository, type MedicineChanges } from './medicines.repository.js';

export const PAGE_SIZE = 20;
const RECENT_MOVEMENTS = 20;

@Injectable()
export class MedicinesService {
  constructor(
    private readonly medicines: MedicinesRepository,
    private readonly inventory: InventoryService,
    private readonly transactions: Transactions,
  ) {}

  async list(pharmacyId: string, q: { search?: string; lowStock?: boolean; page: number }) {
    const rows = await this.medicines.list(pharmacyId, {
      search: q.search,
      lowStock: q.lowStock,
      limit: PAGE_SIZE,
      offset: (q.page - 1) * PAGE_SIZE,
    });
    // ponytail: total comes from count(*) over(); a page past the end reports total 0
    const total = rows[0]?.total ?? 0;
    return { items: rows.map(({ total: _, ...m }) => m), total, page: q.page, pageSize: PAGE_SIZE };
  }

  /** Details + all batches (with `expired` flag) + the most recent movements. */
  async get(pharmacyId: string, id: string) {
    const medicine = await this.medicines.findById(pharmacyId, id);
    if (!medicine) throw new NotFoundException('Medicine not found');
    const [batches, movements] = await Promise.all([
      this.inventory.listBatches(id),
      this.inventory.listMovements(pharmacyId, { medicineId: id, limit: RECENT_MOVEMENTS, offset: 0 }),
    ]);
    return { ...medicine, batches, movements };
  }

  async create(pharmacyId: string, data: Required<Pick<MedicineChanges, 'name'>> & MedicineChanges) {
    const medicine = await this.medicines.create({ ...data, pharmacyId });
    return { ...medicine, stock: 0, nearestExpiry: null };
  }

  async update(pharmacyId: string, id: string, data: MedicineChanges) {
    if (Object.keys(data).length > 0 && !(await this.medicines.update(pharmacyId, id, data))) {
      throw new NotFoundException('Medicine not found');
    }
    return this.get(pharmacyId, id);
  }

  /** Hard delete when unused; soft delete (hidden, history kept) once it has batches or sales. */
  remove(pharmacyId: string, id: string) {
    return this.transactions.run(async (tx) => {
      if (!(await this.medicines.findById(pharmacyId, id, tx))) {
        throw new NotFoundException('Medicine not found');
      }
      const soft = await this.medicines.hasHistory(id, tx);
      await (soft ? this.medicines.softDelete(id, tx) : this.medicines.hardDelete(id, tx));
      return { deleted: soft ? 'soft' : 'hard' };
    });
  }
}
