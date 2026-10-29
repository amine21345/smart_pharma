import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Transactions, type Tx } from '../db/db.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { validateImport } from './sales-import.js';
import { SalesRepository, type NewSaleItem, type SaleFilters } from './sales.repository.js';

export const PAGE_SIZE = 20;
const round2 = (n: number) => Math.round(n * 100) / 100;
const NOON = 12 * 3_600_000; // imported days are stored at 12:00 UTC (same as the demo seed)

@Injectable()
export class SalesService {
  constructor(
    private readonly sales: SalesRepository,
    private readonly inventory: InventoryService,
    private readonly transactions: Transactions,
  ) {}

  /**
   * One transaction: for each line, FEFO picks batches, each pick becomes a sale_item with its
   * batch and a `sale` movement. Any short line (409) rolls the whole sale back.
   */
  async create(pharmacyId: string, userId: string, lines: { medicineId: string; quantity: number }[]) {
    const saleId = await this.transactions.run(async (tx) => {
      const sale = await this.sales.create({ pharmacyId, userId, source: 'app' }, tx);
      for (const line of lines) {
        for (const pick of await this.inventory.allocate(pharmacyId, line.medicineId, line.quantity, tx)) {
          await this.sales.insertItems(
            [{ saleId: sale.id, medicineId: line.medicineId, batchId: pick.batchId, quantity: pick.quantity }],
            tx,
          );
          await this.inventory.move(
            { pharmacyId, batchId: pick.batchId, type: 'sale', quantity: -pick.quantity, userId, saleId: sale.id },
            tx,
          );
        }
      }
      return sale.id;
    });
    return this.get(pharmacyId, saleId);
  }

  async list(pharmacyId: string, q: SaleFilters & { page: number }) {
    const { page, ...filters } = q;
    const rows = await this.sales.list(pharmacyId, {
      ...filters,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    });
    const items = await this.withItems(rows.map(({ total: _, ...sale }) => sale));
    // ponytail: total comes from count(*) over(); a page past the end reports total 0
    return { items, total: rows[0]?.total ?? 0, page, pageSize: PAGE_SIZE };
  }

  async get(pharmacyId: string, saleId: string) {
    const [row] = await this.sales.list(pharmacyId, { id: saleId, limit: 1, offset: 0 });
    if (!row) throw new NotFoundException('Sale not found');
    const { total: _, ...sale } = row;
    return (await this.withItems([sale]))[0];
  }

  /** Owner-only (controller). Puts each batch's units back with a +`return` movement; never deletes. */
  async void(pharmacyId: string, saleId: string, userId: string) {
    await this.transactions.run(async (tx) => {
      const sale = await this.sales.lock(pharmacyId, saleId, tx);
      if (!sale) throw new NotFoundException('Sale not found');
      if (sale.source === 'import') throw new BadRequestException('Imported history cannot be voided');
      if (sale.voidedAt) throw new ConflictException('Sale is already voided');
      for (const item of await this.sales.rawItems(saleId, tx)) {
        if (!item.batchId) continue; // app sales always have a batch; guard anyway
        await this.inventory.move(
          { pharmacyId, batchId: item.batchId, type: 'return', quantity: item.quantity, userId, saleId, reason: 'Sale voided' },
          tx,
        );
      }
      await this.sales.setVoided(saleId, tx);
    });
    return this.get(pharmacyId, saleId);
  }

  summary(
    pharmacyId: string,
    q: { groupBy: 'day' | 'week' | 'month'; medicineId?: string; from?: string; to?: string },
  ) {
    return this.sales.summary(pharmacyId, q);
  }

  /**
   * History import: one `source='import'` sale per day, never touches batches or movements.
   * Dry run only validates. A commit re-validates under a per-pharmacy lock, so two uploads of
   * the same days can't both pass the "already imported" check.
   */
  async import(pharmacyId: string, csv: string, dryRun: boolean) {
    const today = new Date().toISOString().slice(0, 10);
    const check = async (tx?: Tx) =>
      validateImport(csv, await this.sales.medicineKeys(pharmacyId, tx), {
        today,
        importedDates: await this.sales.importedDates(pharmacyId, tx),
      });

    if (dryRun) {
      const { valid, errors } = await check();
      return { valid, errors };
    }

    return this.transactions.run(async (tx) => {
      await this.sales.lockImports(pharmacyId, tx);
      const { rows, errors } = await check(tx);
      if (errors.length) throw new BadRequestException({ message: 'CSV has errors', errors });

      const saleIdByDay = new Map<string, string>();
      for (const r of rows) if (!saleIdByDay.has(r.date)) saleIdByDay.set(r.date, randomUUID());
      const sales = [...saleIdByDay].map(([day, id]) => ({
        id,
        pharmacyId,
        source: 'import' as const,
        soldAt: new Date(Date.parse(`${day}T00:00:00Z`) + NOON),
      }));
      const items: NewSaleItem[] = rows.map((r) => ({
        saleId: saleIdByDay.get(r.date)!,
        medicineId: r.medicineId,
        quantity: r.quantity,
      }));
      for (let i = 0; i < sales.length; i += 1000) await this.sales.insertMany(sales.slice(i, i + 1000), tx);
      for (let i = 0; i < items.length; i += 2000) await this.sales.insertItems(items.slice(i, i + 2000), tx);
      return { imported: items.length, days: sales.length };
    });
  }

  private async withItems<T extends { id: string }>(rows: T[]) {
    const items = await this.sales.itemsFor(rows.map((r) => r.id));
    return rows.map((sale) => {
      const own = items.filter((i) => i.saleId === sale.id).map(({ saleId: _, ...item }) => item);
      return { ...sale, totalUnits: round2(own.reduce((s, i) => s + i.quantity, 0)), items: own };
    });
  }
}
