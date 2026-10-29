import { Inject, Injectable } from '@nestjs/common';
import { and, asc, countDistinct, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { batches, medicines, purchaseOrderItems, purchaseOrders, suppliers } from '../db/schema.js';

export type Supplier = typeof suppliers.$inferSelect;
export type SupplierChanges = Partial<Pick<Supplier, 'name' | 'phone' | 'email'>>;
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type PurchaseOrderStatus = PurchaseOrder['status'];
export type OrderChanges = Partial<Pick<PurchaseOrder, 'supplierId' | 'note' | 'status' | 'sentAt' | 'receivedAt'>>;
export type ItemChanges = Partial<
  Pick<typeof purchaseOrderItems.$inferInsert, 'quantity' | 'unitCost' | 'receivedQuantity' | 'batchId'>
>;

const supplierColumns = { id: suppliers.id, name: suppliers.name, phone: suppliers.phone, email: suppliers.email };

// Items have no pharmacy_id: they are only ever reached through an order already scoped to the pharmacy.
@Injectable()
export class PurchaseOrdersRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  listSuppliers(pharmacyId: string, tx: Executor = this.db) {
    return tx.select(supplierColumns).from(suppliers).where(eq(suppliers.pharmacyId, pharmacyId)).orderBy(asc(suppliers.name));
  }

  async findSupplier(pharmacyId: string, id: string, tx: Executor = this.db) {
    const [row] = await tx
      .select(supplierColumns)
      .from(suppliers)
      .where(and(eq(suppliers.id, id), eq(suppliers.pharmacyId, pharmacyId)));
    return row;
  }

  async createSupplier(data: typeof suppliers.$inferInsert, tx: Executor = this.db) {
    const [row] = await tx.insert(suppliers).values(data).returning(supplierColumns);
    return row;
  }

  async updateSupplier(pharmacyId: string, id: string, data: SupplierChanges, tx: Executor = this.db) {
    const [row] = await tx
      .update(suppliers)
      .set(data)
      .where(and(eq(suppliers.id, id), eq(suppliers.pharmacyId, pharmacyId)))
      .returning(supplierColumns);
    return row;
  }

  async deleteSupplier(pharmacyId: string, id: string, tx: Executor = this.db) {
    const [row] = await tx
      .delete(suppliers)
      .where(and(eq(suppliers.id, id), eq(suppliers.pharmacyId, pharmacyId)))
      .returning({ id: suppliers.id });
    return row;
  }

  /** How many of `ids` are live medicines of the pharmacy. */
  async countMedicines(pharmacyId: string, ids: string[], tx: Executor = this.db) {
    const [row] = await tx
      .select({ n: countDistinct(medicines.id) })
      .from(medicines)
      .where(and(inArray(medicines.id, ids), eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)));
    return row.n;
  }

  /** Orders with supplier name, item count and total units. */
  list(pharmacyId: string, status: PurchaseOrderStatus | undefined, tx: Executor = this.db) {
    return this.headers(tx)
      .where(and(eq(purchaseOrders.pharmacyId, pharmacyId), status ? eq(purchaseOrders.status, status) : undefined))
      .orderBy(desc(purchaseOrders.createdAt));
  }

  async find(pharmacyId: string, id: string, tx: Executor = this.db) {
    const [row] = await this.headers(tx).where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.pharmacyId, pharmacyId)));
    return row;
  }

  /** SELECT ... FOR UPDATE, so status changes on one order queue up. */
  async lock(pharmacyId: string, id: string, tx: Executor): Promise<PurchaseOrder | undefined> {
    const [row] = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.pharmacyId, pharmacyId)))
      .for('update');
    return row;
  }

  /** The most recent draft for this supplier (null = no supplier), locked. */
  async lockNewestDraft(pharmacyId: string, supplierId: string | null, tx: Executor) {
    const [row] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.pharmacyId, pharmacyId),
          eq(purchaseOrders.status, 'draft'),
          supplierId ? eq(purchaseOrders.supplierId, supplierId) : isNull(purchaseOrders.supplierId),
        ),
      )
      .orderBy(desc(purchaseOrders.createdAt))
      .limit(1)
      .for('update');
    return row;
  }

  async create(data: typeof purchaseOrders.$inferInsert, tx: Executor = this.db): Promise<PurchaseOrder> {
    const [row] = await tx.insert(purchaseOrders).values(data).returning();
    return row;
  }

  async update(id: string, data: OrderChanges, tx: Executor = this.db) {
    await tx.update(purchaseOrders).set(data).where(eq(purchaseOrders.id, id));
  }

  async delete(id: string, tx: Executor = this.db) {
    await tx.delete(purchaseOrders).where(eq(purchaseOrders.id, id));
  }

  items(orderId: string, tx: Executor = this.db) {
    return tx
      .select({
        id: purchaseOrderItems.id,
        medicineId: purchaseOrderItems.medicineId,
        medicineName: medicines.name,
        quantity: purchaseOrderItems.quantity,
        unitCost: purchaseOrderItems.unitCost,
        receivedQuantity: purchaseOrderItems.receivedQuantity,
        batchId: purchaseOrderItems.batchId,
        batchNumber: batches.batchNumber,
        expiryDate: batches.expiryDate,
      })
      .from(purchaseOrderItems)
      .innerJoin(medicines, eq(medicines.id, purchaseOrderItems.medicineId))
      .leftJoin(batches, eq(batches.id, purchaseOrderItems.batchId))
      .where(eq(purchaseOrderItems.purchaseOrderId, orderId))
      .orderBy(asc(medicines.name));
  }

  /** Adds `quantity` to the line for this medicine, creating it if needed. */
  async addItem(orderId: string, medicineId: string, quantity: number, tx: Executor = this.db) {
    await tx
      .insert(purchaseOrderItems)
      .values({ purchaseOrderId: orderId, medicineId, quantity })
      .onConflictDoUpdate({
        target: [purchaseOrderItems.purchaseOrderId, purchaseOrderItems.medicineId],
        set: { quantity: sql`${purchaseOrderItems.quantity} + excluded.quantity` },
      });
  }

  async updateItem(orderId: string, itemId: string, data: ItemChanges, tx: Executor = this.db) {
    const [row] = await tx
      .update(purchaseOrderItems)
      .set(data)
      .where(and(eq(purchaseOrderItems.id, itemId), eq(purchaseOrderItems.purchaseOrderId, orderId)))
      .returning({ id: purchaseOrderItems.id });
    return row;
  }

  async deleteItem(orderId: string, itemId: string, tx: Executor = this.db) {
    const [row] = await tx
      .delete(purchaseOrderItems)
      .where(and(eq(purchaseOrderItems.id, itemId), eq(purchaseOrderItems.purchaseOrderId, orderId)))
      .returning({ id: purchaseOrderItems.id });
    return row;
  }

  private headers(tx: Executor) {
    return tx
      .select({
        id: purchaseOrders.id,
        status: purchaseOrders.status,
        supplierId: purchaseOrders.supplierId,
        supplierName: suppliers.name,
        note: purchaseOrders.note,
        itemCount: sql<number>`count(${purchaseOrderItems.id})`.mapWith(Number),
        totalUnits: sql<number>`coalesce(sum(${purchaseOrderItems.quantity}), 0)`.mapWith(Number),
        createdAt: purchaseOrders.createdAt,
        sentAt: purchaseOrders.sentAt,
        receivedAt: purchaseOrders.receivedAt,
      })
      .from(purchaseOrders)
      .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .leftJoin(purchaseOrderItems, eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id))
      .groupBy(purchaseOrders.id, suppliers.name)
      .$dynamic();
  }
}
