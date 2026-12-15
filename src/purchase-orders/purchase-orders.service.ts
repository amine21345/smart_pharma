import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { isForeignKeyViolation, isUniqueViolation, Transactions, type Tx } from '../db/db.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import {
  PurchaseOrdersRepository,
  type ItemChanges,
  type PurchaseOrderStatus,
  type SupplierChanges,
  type SupplierProductChanges,
} from './purchase-orders.repository.js';

export type ReceiveLine = {
  itemId: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  unitCost?: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;

export type SupplierStats = { ordersReceived: number; medianLeadDays: number | null; onTimeRate: number | null };

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly orders: PurchaseOrdersRepository,
    private readonly inventory: InventoryService,
    private readonly transactions: Transactions,
    private readonly audit: AuditService,
  ) {}

  private record(pharmacyId: string, userId: string, action: string, id: string, after: object, tx: Tx) {
    return this.audit.record({ pharmacyId, userId, action, entity: 'purchase_order', entityId: id, after }, tx);
  }

  /** Suppliers with their measured reliability (received orders only). */
  async listSuppliers(pharmacyId: string) {
    const [list, stats] = await Promise.all([this.orders.listSuppliers(pharmacyId), this.supplierStats(pharmacyId)]);
    return list.map((s) => ({ ...s, ...(stats.get(s.id) ?? { ordersReceived: 0, medianLeadDays: null, onTimeRate: null }) }));
  }

  async supplierStats(pharmacyId: string): Promise<Map<string, SupplierStats>> {
    const rows = await this.orders.supplierStats(pharmacyId);
    return new Map(
      rows.map((r) => [
        r.supplierId!,
        {
          ordersReceived: r.ordersReceived,
          medianLeadDays: r.medianLeadDays,
          // orders sent before phase 13 have no expected date: left out of the rate
          onTimeRate: r.withExpected ? round2(r.onTime / r.withExpected) : null,
        },
      ]),
    );
  }

  /** Active catalog rows of every supplier, for replenishment. */
  activeProducts(pharmacyId: string) {
    return this.orders.activeProducts(pharmacyId);
  }

  async listProducts(pharmacyId: string, supplierId: string) {
    await this.ensureSupplier(pharmacyId, supplierId);
    return this.orders.listProducts(supplierId);
  }

  async createProduct(
    pharmacyId: string,
    supplierId: string,
    data: Required<Pick<SupplierProductChanges, 'unitPrice' | 'leadTimeDays'>> & SupplierProductChanges & { medicineId: string },
  ) {
    await this.ensureSupplier(pharmacyId, supplierId);
    if (!(await this.orders.countMedicines(pharmacyId, [data.medicineId]))) throw new NotFoundException('Medicine not found');
    try {
      return await this.orders.createProduct({ ...data, supplierId });
    } catch (err) {
      throw isUniqueViolation(err) ? new ConflictException('This supplier already has this medicine') : err;
    }
  }

  async updateProduct(pharmacyId: string, supplierId: string, id: string, data: SupplierProductChanges) {
    await this.ensureSupplier(pharmacyId, supplierId);
    const row = Object.keys(data).length
      ? await this.orders.updateProduct(supplierId, id, data)
      : (await this.orders.listProducts(supplierId)).find((p) => p.id === id);
    if (!row) throw new NotFoundException('Product not found');
    return row;
  }

  async removeProduct(pharmacyId: string, supplierId: string, id: string) {
    await this.ensureSupplier(pharmacyId, supplierId);
    if (!(await this.orders.deleteProduct(supplierId, id))) throw new NotFoundException('Product not found');
  }

  async createSupplier(pharmacyId: string, data: Required<Pick<SupplierChanges, 'name'>> & SupplierChanges) {
    try {
      return await this.orders.createSupplier({ ...data, pharmacyId });
    } catch (err) {
      throw this.duplicateName(err, data.name);
    }
  }

  async updateSupplier(pharmacyId: string, id: string, data: SupplierChanges) {
    try {
      const supplier = Object.keys(data).length
        ? await this.orders.updateSupplier(pharmacyId, id, data)
        : await this.orders.findSupplier(pharmacyId, id);
      if (!supplier) throw new NotFoundException('Supplier not found');
      return supplier;
    } catch (err) {
      throw this.duplicateName(err, data.name);
    }
  }

  async removeSupplier(pharmacyId: string, id: string) {
    try {
      if (!(await this.orders.deleteSupplier(pharmacyId, id))) throw new NotFoundException('Supplier not found');
    } catch (err) {
      if (isForeignKeyViolation(err)) throw new ConflictException('This supplier is used by a purchase order');
      throw err;
    }
  }

  list(pharmacyId: string, status?: PurchaseOrderStatus) {
    return this.orders.list(pharmacyId, status);
  }

  async get(pharmacyId: string, id: string, tx?: Tx) {
    const order = await this.orders.find(pharmacyId, id, tx);
    if (!order) throw new NotFoundException('Purchase order not found');
    return { ...order, items: await this.orders.items(id, tx) };
  }

  /**
   * Accepted replenishment suggestions land here: added to the newest draft for the supplier
   * (or with no supplier), else to a new draft. A medicine already on it gets the quantity added.
   */
  addToDraft(
    pharmacyId: string,
    supplierId: string | undefined,
    items: { medicineId: string; quantity: number }[],
    userId: string,
  ) {
    const merged = new Map<string, number>();
    for (const i of items) merged.set(i.medicineId, round2((merged.get(i.medicineId) ?? 0) + i.quantity));
    return this.transactions.run(async (tx) => {
      if (supplierId) await this.ensureSupplier(pharmacyId, supplierId, tx);
      if ((await this.orders.countMedicines(pharmacyId, [...merged.keys()], tx)) !== merged.size) {
        throw new NotFoundException('Medicine not found');
      }
      // ponytail: two simultaneous accepts for a supplier with no draft may create two drafts; harmless, merge by hand
      const draft =
        (await this.orders.lockNewestDraft(pharmacyId, supplierId ?? null, tx)) ??
        (await this.orders.create({ pharmacyId, supplierId, createdBy: userId }, tx));
      for (const [medicineId, quantity] of merged) {
        // the supplier's catalog price, unless the line already has a cost
        const product = supplierId ? await this.orders.findProduct(supplierId, medicineId, tx) : undefined;
        await this.orders.addItem(draft.id, medicineId, quantity, product?.unitPrice ?? null, tx);
      }
      return this.get(pharmacyId, draft.id, tx);
    });
  }

  update(pharmacyId: string, id: string, data: { supplierId?: string | null; note?: string | null }) {
    return this.transactions.run(async (tx) => {
      await this.lockWithStatus(pharmacyId, id, 'draft', tx);
      if (data.supplierId) await this.ensureSupplier(pharmacyId, data.supplierId, tx);
      if (Object.keys(data).length) await this.orders.update(id, data, tx);
      return this.get(pharmacyId, id, tx);
    });
  }

  updateItem(pharmacyId: string, id: string, itemId: string, data: Pick<ItemChanges, 'quantity' | 'unitCost'>) {
    return this.transactions.run(async (tx) => {
      await this.lockWithStatus(pharmacyId, id, 'draft', tx);
      const found = Object.keys(data).length
        ? await this.orders.updateItem(id, itemId, data, tx)
        : (await this.orders.items(id, tx)).find((i) => i.id === itemId);
      if (!found) throw new NotFoundException('Item not found');
      return this.get(pharmacyId, id, tx);
    });
  }

  removeItem(pharmacyId: string, id: string, itemId: string) {
    return this.transactions.run(async (tx) => {
      await this.lockWithStatus(pharmacyId, id, 'draft', tx);
      if (!(await this.orders.deleteItem(id, itemId, tx))) throw new NotFoundException('Item not found');
    });
  }

  remove(pharmacyId: string, id: string, userId: string) {
    return this.transactions.run(async (tx) => {
      const order = await this.lockWithStatus(pharmacyId, id, 'draft', tx);
      const items = await this.orders.items(id, tx);
      await this.orders.delete(id, tx);
      await this.record(pharmacyId, userId, 'order.delete', id, { status: 'deleted', supplierId: order.supplierId, items: items.length }, tx);
    });
  }

  send(pharmacyId: string, id: string, userId: string) {
    return this.transactions.run(async (tx) => {
      const order = await this.lockWithStatus(pharmacyId, id, 'draft', tx);
      const items = await this.orders.items(id, tx);
      if (!items.length) throw new ConflictException('Add at least one item before sending');
      const sentAt = new Date();
      const leadDays = await this.orders.promisedLeadDays(id, order.supplierId, tx);
      await this.orders.update(id, { status: 'sent', sentAt, expectedAt: new Date(sentAt.getTime() + leadDays * DAY) }, tx);
      await this.record(pharmacyId, userId, 'order.send', id, { status: 'sent', supplierId: order.supplierId, items: items.length }, tx);
      return this.get(pharmacyId, id, tx);
    });
  }

  /** Every line exactly once; each becomes stock through InventoryService.receive, all in one transaction. */
  receive(pharmacyId: string, id: string, lines: ReceiveLine[], userId: string) {
    return this.transactions.run(async (tx) => {
      const order = await this.lockWithStatus(pharmacyId, id, 'sent', tx);
      const items = await this.orders.items(id, tx);
      const byId = new Map(lines.map((l) => [l.itemId, l]));
      if (byId.size !== lines.length || byId.size !== items.length || items.some((i) => !byId.has(i.id))) {
        throw new BadRequestException('Give every item of the order exactly once');
      }
      // Stock may only land in another pharmacy through a group order of an org that the lead AND every
      // delivery pharmacy still belong to.
      const all = [...new Set([pharmacyId, ...items.map((i) => i.pharmacyId)])];
      if ((order.organizationId || all.length > 1) && (!order.organizationId || (await this.orders.countInOrg(order.organizationId, all, tx)) !== all.length)) {
        throw new ConflictException('A delivery pharmacy of this order is no longer in the organization');
      }
      for (const item of items) {
        const line = byId.get(item.id)!;
        // item.pharmacyId: a group order's line becomes stock in its own location
        const { batch } = await this.inventory.receive(
          item.pharmacyId,
          item.medicineId,
          {
            batchNumber: line.batchNumber,
            expiryDate: line.expiryDate,
            quantity: line.quantity,
            unitCost: line.unitCost ?? item.unitCost ?? undefined,
            reason: `Purchase order ${id.slice(0, 8)}`,
          },
          userId,
          tx,
        );
        await this.orders.updateItem(id, item.id, { receivedQuantity: line.quantity, batchId: batch.id }, tx);
      }
      await this.orders.update(id, { status: 'received', receivedAt: new Date() }, tx);
      // one entry per pharmacy that got stock (only the order's own pharmacy unless it's a group order)
      for (const p of new Set([pharmacyId, ...items.map((i) => i.pharmacyId)])) {
        const mine = items.filter((i) => i.pharmacyId === p || p === pharmacyId).map((i) => i.id);
        await this.record(
          p,
          userId,
          'order.receive',
          id,
          {
            status: 'received',
            ...(p !== pharmacyId && { groupOrderOf: pharmacyId }),
            lines: lines.filter((l) => mine.includes(l.itemId)).map((l) => ({ itemId: l.itemId, quantity: l.quantity, batchNumber: l.batchNumber })),
          },
          tx,
        );
      }
      return this.get(pharmacyId, id, tx);
    });
  }

  /**
   * Group purchasing (phase 15): the draft orders `orderIds` (accepted suggestions of several pharmacies of the
   * org) become one draft group order held by `leadPharmacyId`. Lines keep their own pharmacy's medicine, so
   * receiving puts the stock in each location (the delivery split). The source drafts are deleted.
   */
  createGroup(organizationId: string, leadPharmacyId: string, orgPharmacyIds: string[], orderIds: string[], userId: string) {
    return this.transactions.run(async (tx) => {
      const sources = await this.orders.lockDrafts(orderIds, orgPharmacyIds, tx);
      if (sources.length !== new Set(orderIds).size) {
        throw new NotFoundException('Every order must be a draft of a pharmacy of this organization');
      }
      const order = await this.orders.create({ pharmacyId: leadPharmacyId, organizationId, createdBy: userId }, tx);
      let lines = 0;
      for (const s of sources) {
        for (const item of await this.orders.items(s.id, tx)) {
          await this.orders.addItem(order.id, item.medicineId, item.quantity, item.unitCost, tx); // same medicine twice -> summed
          lines++;
        }
        await this.orders.delete(s.id, tx);
        await this.record(s.pharmacyId, userId, 'order.grouped', s.id, { status: 'grouped', groupOrderId: order.id }, tx);
      }
      await this.record(
        leadPharmacyId,
        userId,
        'order.group_create',
        order.id,
        { status: 'draft', organizationId, fromOrders: sources.map((s) => ({ id: s.id, pharmacyId: s.pharmacyId })), lines },
        tx,
      );
      return this.get(leadPharmacyId, order.id, tx);
    });
  }

  /** Draft orders of these pharmacies that a group order could combine. */
  drafts(pharmacyIds: string[]) {
    return pharmacyIds.length ? this.orders.drafts(pharmacyIds) : Promise.resolve([]);
  }

  /** The org's group orders, one entry per order with its delivery split. */
  async groupOrders(organizationId: string) {
    const rows = await this.orders.groupOrders(organizationId);
    const byOrder = new Map<string, { id: string; status: PurchaseOrderStatus; leadPharmacyId: string; supplierName: string | null; createdAt: Date; split: { pharmacyId: string; pharmacyName: string; lines: number; units: number }[] }>();
    for (const r of rows) {
      const o = byOrder.get(r.id) ?? { id: r.id, status: r.status, leadPharmacyId: r.leadPharmacyId, supplierName: r.supplierName, createdAt: r.createdAt, split: [] };
      o.split.push({ pharmacyId: r.pharmacyId, pharmacyName: r.pharmacyName, lines: r.lines, units: round2(r.units) });
      byOrder.set(r.id, o);
    }
    return [...byOrder.values()];
  }

  private async lockWithStatus(pharmacyId: string, id: string, status: PurchaseOrderStatus, tx: Tx) {
    const order = await this.orders.lock(pharmacyId, id, tx);
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.status !== status) {
      throw new ConflictException(`Only ${status} orders allow this; this one is ${order.status}`);
    }
    return order;
  }

  private async ensureSupplier(pharmacyId: string, id: string, tx?: Tx) {
    if (!(await this.orders.findSupplier(pharmacyId, id, tx))) throw new NotFoundException('Supplier not found');
  }

  private duplicateName(err: unknown, name?: string) {
    return isUniqueViolation(err) ? new ConflictException(`A supplier named ${name} already exists`) : err;
  }
}
