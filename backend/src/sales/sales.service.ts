import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { CashSessionsService } from '../cash-sessions/cash-sessions.service.js';
import { Transactions, type Tx } from '../db/db.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { MailService } from '../mail/mail.service.js';
import type { Role } from '../pharmacies/pharmacies.repository.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { PricingError, priceSale, split, type Discount } from './pricing.js';
import { receiptHtml } from './receipt-html.js';
import { validateImport } from './sales-import.js';
import {
  SalesRepository,
  type NewSaleItem,
  type SaleFilters,
} from './sales.repository.js';

export const PAGE_SIZE = 20;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const NOON = 12 * 3_600_000; // imported days are stored at 12:00 UTC (same as the demo seed)

export type Actor = { userId: string; role: Role };
export type NewSale = {
  items: { medicineId: string; quantity: number; discount?: Discount }[];
  discount?: Discount;
  payments?: { method: string; amount: number }[];
  prescriptionRef?: string;
};
export type NewReturn = {
  items: { saleItemId: string; quantity: number; restock: boolean }[];
  reason: string;
  refundMethod: string;
};

@Injectable()
export class SalesService {
  constructor(
    private readonly sales: SalesRepository,
    private readonly inventory: InventoryService,
    private readonly transactions: Transactions,
    private readonly pharmacies: PharmaciesService,
    private readonly cashSessions: CashSessionsService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  /** Any member. The audit entry says the receipt was emailed, not to whom (data minimization). */
  async emailReceipt(pharmacyId: string, saleId: string, to: string, userId: string) {
    const [sale, pharmacy] = await Promise.all([this.get(pharmacyId, saleId), this.pharmacies.get(pharmacyId)]);
    if (sale.source === 'import') throw new BadRequestException('Imported history has no receipt');
    await this.mail.send({
      to,
      subject: `${pharmacy.name}: receipt #${sale.receiptNumber ?? ''}`.trim(),
      html: receiptHtml(sale, pharmacy),
    });
    await this.transactions.run((tx) =>
      this.audit.record({ pharmacyId, userId, action: 'sale.email_receipt', entity: 'sale', entityId: saleId }, tx),
    );
  }

  /**
   * One transaction: price the lines (snapshot of price and tax, discounts), then for each line FEFO
   * picks batches; each pick becomes a sale_item with its share of the line's gross and discount, and
   * a `sale` movement. POS sales (with `payments`) need the cashier's open till and payments equal to
   * the total. The receipt number is taken last, so the pharmacy row stays locked as briefly as
   * possible. Any failure (short stock 409, unpriced 400, ...) rolls everything back.
   */
  async create(pharmacyId: string, actor: Actor, dto: NewSale) {
    const pharmacy = await this.pharmacies.get(pharmacyId);
    for (const p of dto.payments ?? []) {
      if (!pharmacy.paymentMethods.includes(p.method)) {
        throw new BadRequestException(`Unknown payment method "${p.method}"`);
      }
    }
    const prescriptionRef = dto.prescriptionRef?.trim() || null;

    const saleId = await this.transactions.run(async (tx) => {
      const info = new Map(
        (
          await this.sales.priceInfo(
            pharmacyId,
            [...new Set(dto.items.map((l) => l.medicineId))],
            tx,
          )
        ).map((m) => [m.id, m]),
      );
      const lines = dto.items.map((line) => {
        const m = info.get(line.medicineId);
        if (!m) throw new NotFoundException('Medicine not found');
        if (m.sellingPrice === null)
          throw new BadRequestException(
            `Set a selling price for ${m.name} before selling it`,
          );
        if (m.prescriptionRequired && !prescriptionRef)
          throw new BadRequestException(
            `${m.name} needs a prescription reference`,
          );
        return {
          ...line,
          sellingPrice: m.sellingPrice,
          packSize: m.packSize,
          taxRate: m.taxRate,
        };
      });

      let priced: ReturnType<typeof priceSale>;
      try {
        priced = priceSale(lines, dto.discount);
      } catch (err) {
        if (err instanceof PricingError)
          throw new BadRequestException(err.message);
        throw err;
      }
      if (
        actor.role === 'staff' &&
        priced.discountPercent > pharmacy.maxStaffDiscountPercent
      ) {
        throw new ForbiddenException(
          `Discounts above ${pharmacy.maxStaffDiscountPercent}% need an owner or pharmacist`,
        );
      }

      let cashSessionId: string | null = null;
      if (dto.payments) {
        cashSessionId = (
          await this.cashSessions.requireOpen(pharmacyId, actor.userId, tx)
        ).id;
        const paid = round3(dto.payments.reduce((sum, p) => sum + p.amount, 0));
        if (paid !== priced.total) {
          throw new BadRequestException(
            `Payments (${paid}) must add up to the total (${priced.total})`,
          );
        }
      }

      const sale = await this.sales.create(
        { pharmacyId, userId: actor.userId, source: 'app', cashSessionId },
        tx,
      );
      for (const [i, line] of lines.entries()) {
        const unitPrice = round4(line.sellingPrice / line.packSize);
        const picks = await this.inventory.allocate(
          pharmacyId,
          line.medicineId,
          line.quantity,
          tx,
        );
        const qty = picks.map((p) => p.quantity);
        const gross = split(priced.lines[i].gross, qty);
        const discount = split(priced.lines[i].discount, qty);
        for (const [j, pick] of picks.entries()) {
          await this.sales.insertItems(
            [
              {
                saleId: sale.id,
                medicineId: line.medicineId,
                batchId: pick.batchId,
                quantity: pick.quantity,
                unitPrice,
                taxRate: line.taxRate,
                gross: gross[j],
                discount: discount[j],
              },
            ],
            tx,
          );
          await this.inventory.move(
            {
              pharmacyId,
              batchId: pick.batchId,
              type: 'sale',
              quantity: -pick.quantity,
              userId: actor.userId,
              saleId: sale.id,
            },
            tx,
          );
        }
      }
      await this.sales.insertPayments(
        (dto.payments ?? []).map((p) => ({ saleId: sale.id, ...p })),
        tx,
      );
      const receiptNumber = await this.sales.nextReceiptNumber(pharmacyId, tx);
      await this.sales.finish(
        sale.id,
        {
          total: priced.total,
          taxTotal: priced.taxTotal,
          discount: priced.discount,
          prescriptionRef,
          receiptNumber,
        },
        tx,
      );
      // Every discount is on the sale with its cashier; those above the staff limit are also audited.
      if (priced.discountPercent > pharmacy.maxStaffDiscountPercent) {
        await this.audit.record(
          {
            pharmacyId,
            userId: actor.userId,
            action: 'sale.discount',
            entity: 'sale',
            entityId: sale.id,
            after: {
              receiptNumber,
              discount: priced.discount,
              discountPercent: priced.discountPercent,
              limitPercent: pharmacy.maxStaffDiscountPercent,
              total: priced.total,
            },
          },
          tx,
        );
      }
      return sale.id;
    });
    return this.get(pharmacyId, saleId);
  }

  /**
   * Partial return: chosen lines and quantities of an app sale. Restocked units go back to the batch
   * they came from with a `return` movement; unsellable ones (opened, damaged) stay out of stock.
   * The refund is each line's paid amount (after discounts) pro rata. A cash refund needs the
   * cashier's open till; other refunds join it when one is open.
   */
  async createReturn(
    pharmacyId: string,
    saleId: string,
    actor: Actor,
    dto: NewReturn,
  ) {
    const pharmacy = await this.pharmacies.get(pharmacyId);
    if (!pharmacy.paymentMethods.includes(dto.refundMethod)) {
      throw new BadRequestException(
        `Unknown refund method "${dto.refundMethod}"`,
      );
    }
    await this.transactions.run(async (tx) => {
      const sale = await this.sales.lock(pharmacyId, saleId, tx);
      if (!sale) throw new NotFoundException('Sale not found');
      if (sale.source === 'import')
        throw new BadRequestException('Imported history cannot be returned');
      if (sale.voidedAt) throw new ConflictException('Sale is voided');

      const items = new Map(
        (await this.sales.rawItems(saleId, tx)).map((i) => [i.id, i]),
      );
      const returned = await this.sales.returnedQuantities(saleId, tx);
      const lines = dto.items.map((line) => {
        const item = items.get(line.saleItemId);
        if (!item)
          throw new BadRequestException('That line is not part of this sale');
        const left = round2(item.quantity - (returned.get(item.id) ?? 0));
        if (line.quantity > left)
          throw new ConflictException(
            `Only ${left} of that line can still be returned`,
          );
        returned.set(
          item.id,
          round2((returned.get(item.id) ?? 0) + line.quantity),
        ); // same line twice in one return
        const paid = (item.gross ?? 0) - (item.discount ?? 0);
        return {
          ...line,
          item,
          amount: round3((paid * line.quantity) / item.quantity),
        };
      });

      const session =
        dto.refundMethod === 'cash'
          ? await this.cashSessions.requireOpen(pharmacyId, actor.userId, tx)
          : await this.cashSessions.findOpen(pharmacyId, actor.userId, tx);
      const ret = await this.sales.insertReturn(
        {
          saleId,
          userId: actor.userId,
          cashSessionId: session?.id ?? null,
          reason: dto.reason,
          refundMethod: dto.refundMethod,
          refundAmount: round3(lines.reduce((sum, l) => sum + l.amount, 0)),
        },
        tx,
      );
      await this.audit.record(
        {
          pharmacyId,
          userId: actor.userId,
          action: 'sale.return',
          entity: 'sale',
          entityId: saleId,
          after: {
            receiptNumber: sale.receiptNumber,
            refundAmount: ret.refundAmount,
            refundMethod: dto.refundMethod,
            reason: dto.reason,
            items: lines.map((l) => ({ saleItemId: l.item.id, quantity: l.quantity, restock: l.restock, amount: l.amount })),
          },
        },
        tx,
      );
      await this.sales.insertReturnItems(
        lines.map((l) => ({
          returnId: ret.id,
          saleItemId: l.item.id,
          quantity: l.quantity,
          restock: l.restock,
          amount: l.amount,
        })),
        tx,
      );
      for (const l of lines) {
        if (!l.restock || !l.item.batchId) continue;
        await this.inventory.move(
          {
            pharmacyId,
            batchId: l.item.batchId,
            type: 'return',
            quantity: l.quantity,
            userId: actor.userId,
            saleId,
            reason: `Customer return: ${dto.reason}`,
          },
          tx,
        );
      }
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
    const items = await this.withItems(
      rows.map(({ matching: _, ...sale }) => sale),
    );
    // ponytail: total comes from count(*) over(); a page past the end reports total 0
    return { items, total: rows[0]?.matching ?? 0, page, pageSize: PAGE_SIZE };
  }

  async get(pharmacyId: string, saleId: string) {
    const [row] = await this.sales.list(pharmacyId, {
      id: saleId,
      limit: 1,
      offset: 0,
    });
    if (!row) throw new NotFoundException('Sale not found');
    const { matching: _, ...sale } = row;
    return (await this.withItems([sale]))[0];
  }

  /**
   * Owner-only (controller). Puts each batch's units back with a +`return` movement; never deletes.
   * Not after a partial return (use returns for the rest), nor once its till is closed.
   */
  async void(pharmacyId: string, saleId: string, userId: string) {
    await this.transactions.run(async (tx) => {
      const sale = await this.sales.lock(pharmacyId, saleId, tx);
      if (!sale) throw new NotFoundException('Sale not found');
      if (sale.source === 'import')
        throw new BadRequestException('Imported history cannot be voided');
      if (sale.voidedAt) throw new ConflictException('Sale is already voided');
      if ((await this.sales.returnedQuantities(saleId, tx)).size > 0) {
        throw new ConflictException(
          'This sale has returns; return the remaining lines instead',
        );
      }
      await this.cashSessions.assertNotClosed(
        pharmacyId,
        sale.cashSessionId,
        tx,
      );
      for (const item of await this.sales.rawItems(saleId, tx)) {
        if (!item.batchId) continue; // app sales always have a batch; guard anyway
        await this.inventory.move(
          {
            pharmacyId,
            batchId: item.batchId,
            type: 'return',
            quantity: item.quantity,
            userId,
            saleId,
            reason: 'Sale voided',
          },
          tx,
        );
      }
      await this.sales.setVoided(saleId, tx);
      await this.audit.record(
        {
          pharmacyId,
          userId,
          action: 'sale.void',
          entity: 'sale',
          entityId: saleId,
          before: { receiptNumber: sale.receiptNumber, total: sale.total, soldAt: sale.soldAt, cashierId: sale.userId },
        },
        tx,
      );
    });
    return this.get(pharmacyId, saleId);
  }

  summary(
    pharmacyId: string,
    q: {
      groupBy: 'day' | 'week' | 'month';
      medicineId?: string;
      from?: string;
      to?: string;
    },
  ) {
    return this.sales.summary(pharmacyId, q);
  }

  /**
   * History import: one `source='import'` sale per day, never touches batches or movements.
   * Dry run only validates. A commit re-validates under a per-pharmacy lock, so two uploads of
   * the same days can't both pass the "already imported" check.
   */
  async import(pharmacyId: string, csv: string, dryRun: boolean) {
    const today = await this.pharmacies.today(pharmacyId);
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
      if (errors.length)
        throw new BadRequestException({ message: 'CSV has errors', errors });

      const saleIdByDay = new Map<string, string>();
      for (const r of rows)
        if (!saleIdByDay.has(r.date)) saleIdByDay.set(r.date, randomUUID());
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
      for (let i = 0; i < sales.length; i += 1000)
        await this.sales.insertMany(sales.slice(i, i + 1000), tx);
      for (let i = 0; i < items.length; i += 2000)
        await this.sales.insertItems(items.slice(i, i + 2000), tx);
      return { imported: items.length, days: sales.length };
    });
  }

  private async withItems<T extends { id: string }>(rows: T[]) {
    const ids = rows.map((r) => r.id);
    const [items, payments, returns] = await Promise.all([
      this.sales.itemsFor(ids),
      this.sales.paymentsFor(ids),
      this.sales.returnsFor(ids),
    ]);
    const own = <R extends { saleId: string }>(list: R[], saleId: string) =>
      list.filter((r) => r.saleId === saleId).map(({ saleId: _, ...r }) => r);
    return rows.map((sale) => {
      const saleItems = own(items, sale.id);
      return {
        ...sale,
        totalUnits: round2(saleItems.reduce((s, i) => s + i.quantity, 0)),
        items: saleItems,
        payments: own(payments, sale.id),
        returns: own(returns, sale.id),
      };
    });
  }
}
