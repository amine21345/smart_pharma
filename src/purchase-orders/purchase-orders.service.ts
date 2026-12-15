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
} from './purchase-orders.repository.js';

export type ReceiveLine = {
  itemId: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  unitCost?: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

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

  listSuppliers(pharmacyId: string) {
    return this.orders.listSuppliers(pharmacyId);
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
      for (const [medicineId, quantity] of merged) await this.orders.addItem(draft.id, medicineId, quantity, tx);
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
      await this.orders.update(id, { status: 'sent', sentAt: new Date() }, tx);
      await this.record(pharmacyId, userId, 'order.send', id, { status: 'sent', supplierId: order.supplierId, items: items.length }, tx);
      return this.get(pharmacyId, id, tx);
    });
  }

  /** Every line exactly once; each becomes stock through InventoryService.receive, all in one transaction. */
  receive(pharmacyId: string, id: string, lines: ReceiveLine[], userId: string) {
    return this.transactions.run(async (tx) => {
      await this.lockWithStatus(pharmacyId, id, 'sent', tx);
      const items = await this.orders.items(id, tx);
      const byId = new Map(lines.map((l) => [l.itemId, l]));
      if (byId.size !== lines.length || byId.size !== items.length || items.some((i) => !byId.has(i.id))) {
        throw new BadRequestException('Give every item of the order exactly once');
      }
      for (const item of items) {
        const line = byId.get(item.id)!;
        const { batch } = await this.inventory.receive(
          pharmacyId,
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
      await this.record(
        pharmacyId,
        userId,
        'order.receive',
        id,
        { status: 'received', lines: lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, batchNumber: l.batchNumber })) },
        tx,
      );
      return this.get(pharmacyId, id, tx);
    });
  }

  private async lockWithStatus(pharmacyId: string, id: string, status: PurchaseOrderStatus, tx: Tx) {
    const order = await this.orders.lock(pharmacyId, id, tx);
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.status !== status) {
      throw new ConflictException(`Only ${status} orders allow this; this one is ${order.status}`);
    }
    return order;
  }

  private async ensureSupplier(pharmacyId: string, id: string, tx: Tx) {
    if (!(await this.orders.findSupplier(pharmacyId, id, tx))) throw new NotFoundException('Supplier not found');
  }

  private duplicateName(err: unknown, name?: string) {
    return isUniqueViolation(err) ? new ConflictException(`A supplier named ${name} already exists`) : err;
  }
}
