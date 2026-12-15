import { Inject, Injectable } from '@nestjs/common';
import { and, asc, countDistinct, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import {
  batches,
  medicines,
  pharmacies,
  pharmacyDayStart,
  pharmacyToday,
  purchaseOrderItems,
  purchaseOrders,
  supplierProducts,
  suppliers,
} from '../db/schema.js';

export type Supplier = typeof suppliers.$inferSelect;
export type SupplierChanges = Partial<Pick<Supplier, 'name' | 'phone' | 'email'>>;
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type PurchaseOrderStatus = PurchaseOrder['status'];
export type OrderChanges = Partial<Pick<PurchaseOrder, 'supplierId' | 'note' | 'status' | 'sentAt' | 'expectedAt' | 'receivedAt'>>;
export type SupplierProductChanges = Partial<
  Pick<typeof supplierProducts.$inferInsert, 'unitPrice' | 'leadTimeDays' | 'minOrderQuantity' | 'packSize' | 'active'>
>;
export type ItemChanges = Partial<
  Pick<typeof purchaseOrderItems.$inferInsert, 'quantity' | 'unitCost' | 'receivedQuantity' | 'batchId'>
>;

const supplierColumns = { id: suppliers.id, name: suppliers.name, phone: suppliers.phone, email: suppliers.email };
const productColumns = {
  id: supplierProducts.id,
  supplierId: supplierProducts.supplierId,
  medicineId: supplierProducts.medicineId,
  unitPrice: supplierProducts.unitPrice,
  leadTimeDays: supplierProducts.leadTimeDays,
  minOrderQuantity: supplierProducts.minOrderQuantity,
  packSize: supplierProducts.packSize,
  active: supplierProducts.active,
};
/** A timestamp's date in the order's pharmacy timezone. */
const localDate = (ts: unknown) =>
  sql`((${ts}) at time zone (select timezone from pharmacies where id = ${purchaseOrders.pharmacyId}))::date`;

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

  /** Per supplier, over its received orders: count, median lead time (local days sent → received), on-time count. */
  supplierStats(pharmacyId: string, tx: Executor = this.db) {
    const leadDays = sql`${localDate(purchaseOrders.receivedAt)} - ${localDate(purchaseOrders.sentAt)}`;
    return tx
      .select({
        supplierId: purchaseOrders.supplierId,
        ordersReceived: sql<number>`count(*)`.mapWith(Number),
        medianLeadDays: sql<number>`percentile_cont(0.5) within group (order by ${leadDays})`.mapWith(Number),
        withExpected: sql<number>`count(${purchaseOrders.expectedAt})`.mapWith(Number),
        onTime: sql<number>`count(*) filter (where ${localDate(purchaseOrders.receivedAt)} <= ${localDate(purchaseOrders.expectedAt)})`.mapWith(
          Number,
        ),
      })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.pharmacyId, pharmacyId),
          eq(purchaseOrders.status, 'received'),
          isNotNull(purchaseOrders.supplierId),
          isNotNull(purchaseOrders.sentAt),
        ),
      )
      .groupBy(purchaseOrders.supplierId);
  }

  /** One supplier's catalog, by medicine name. Deleted medicines left out. */
  listProducts(supplierId: string, tx: Executor = this.db) {
    return tx
      .select({ ...productColumns, medicineName: medicines.name })
      .from(supplierProducts)
      .innerJoin(medicines, eq(medicines.id, supplierProducts.medicineId))
      .where(and(eq(supplierProducts.supplierId, supplierId), isNull(medicines.deletedAt)))
      .orderBy(asc(medicines.name));
  }

  /** Active catalog rows of every supplier of the pharmacy, with the supplier's name (for replenishment). */
  activeProducts(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({ ...productColumns, supplierName: suppliers.name })
      .from(supplierProducts)
      .innerJoin(suppliers, eq(suppliers.id, supplierProducts.supplierId))
      .where(and(eq(suppliers.pharmacyId, pharmacyId), eq(supplierProducts.active, true)));
  }

  async findProduct(supplierId: string, medicineId: string, tx: Executor = this.db) {
    const [row] = await tx
      .select(productColumns)
      .from(supplierProducts)
      .where(and(eq(supplierProducts.supplierId, supplierId), eq(supplierProducts.medicineId, medicineId)));
    return row;
  }

  async createProduct(data: typeof supplierProducts.$inferInsert, tx: Executor = this.db) {
    const [row] = await tx.insert(supplierProducts).values(data).returning(productColumns);
    return row;
  }

  async updateProduct(supplierId: string, id: string, data: SupplierProductChanges, tx: Executor = this.db) {
    const [row] = await tx
      .update(supplierProducts)
      .set(data)
      .where(and(eq(supplierProducts.id, id), eq(supplierProducts.supplierId, supplierId)))
      .returning(productColumns);
    return row;
  }

  async deleteProduct(supplierId: string, id: string, tx: Executor = this.db) {
    const [row] = await tx
      .delete(supplierProducts)
      .where(and(eq(supplierProducts.id, id), eq(supplierProducts.supplierId, supplierId)))
      .returning({ id: supplierProducts.id });
    return row;
  }

  /** Longest promised lead time among the order's lines: the supplier's catalog, else the medicine's own lead time. */
  async promisedLeadDays(orderId: string, supplierId: string | null, tx: Executor = this.db) {
    const [row] = await tx
      .select({ days: sql<number>`max(coalesce(${supplierProducts.leadTimeDays}, ${medicines.leadTimeDays}))`.mapWith(Number) })
      .from(purchaseOrderItems)
      .innerJoin(medicines, eq(medicines.id, purchaseOrderItems.medicineId))
      .leftJoin(
        supplierProducts,
        and(
          eq(supplierProducts.medicineId, purchaseOrderItems.medicineId),
          supplierId ? eq(supplierProducts.supplierId, supplierId) : sql`false`,
        ),
      )
      .where(eq(purchaseOrderItems.purchaseOrderId, orderId));
    return row.days;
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

  /** Draft, non-group orders of these pharmacies: what a group order can combine. */
  drafts(pharmacyIds: string[], tx: Executor = this.db) {
    return this.headers(tx)
      .where(and(inArray(purchaseOrders.pharmacyId, pharmacyIds), eq(purchaseOrders.status, 'draft'), isNull(purchaseOrders.organizationId)))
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
          isNull(purchaseOrders.organizationId), // accepting a suggestion never lands in a group order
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
        // the medicine's pharmacy: the order's own, or (group order) the location this line is delivered to
        pharmacyId: medicines.pharmacyId,
        pharmacyName: pharmacies.name,
        quantity: purchaseOrderItems.quantity,
        unitCost: purchaseOrderItems.unitCost,
        receivedQuantity: purchaseOrderItems.receivedQuantity,
        batchId: purchaseOrderItems.batchId,
        batchNumber: batches.batchNumber,
        expiryDate: batches.expiryDate,
      })
      .from(purchaseOrderItems)
      .innerJoin(medicines, eq(medicines.id, purchaseOrderItems.medicineId))
      .innerJoin(pharmacies, eq(pharmacies.id, medicines.pharmacyId))
      .leftJoin(batches, eq(batches.id, purchaseOrderItems.batchId))
      .where(eq(purchaseOrderItems.purchaseOrderId, orderId))
      .orderBy(asc(pharmacies.name), asc(medicines.name));
  }

  /** Draft, non-group orders among `ids` that belong to one of `pharmacyIds`, locked (group order creation). */
  /** How many of these pharmacies are still in the organization; FOR SHARE so a concurrent detach waits. */
  async countInOrg(organizationId: string, pharmacyIds: string[], tx: Executor) {
    const rows = await tx
      .select({ id: pharmacies.id })
      .from(pharmacies)
      .where(and(inArray(pharmacies.id, pharmacyIds), eq(pharmacies.organizationId, organizationId)))
      .for('share');
    return rows.length;
  }

  lockDrafts(ids: string[], pharmacyIds: string[], tx: Executor) {
    return tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          inArray(purchaseOrders.id, ids),
          inArray(purchaseOrders.pharmacyId, pharmacyIds),
          eq(purchaseOrders.status, 'draft'),
          isNull(purchaseOrders.organizationId),
        ),
      )
      .for('update');
  }

  /** Group orders of the organization (any status), newest first, with the units per delivery pharmacy. */
  groupOrders(organizationId: string, tx: Executor = this.db) {
    return tx
      .select({
        id: purchaseOrders.id,
        status: purchaseOrders.status,
        leadPharmacyId: purchaseOrders.pharmacyId,
        supplierName: suppliers.name,
        createdAt: purchaseOrders.createdAt,
        pharmacyId: medicines.pharmacyId,
        pharmacyName: pharmacies.name,
        lines: sql<number>`count(${purchaseOrderItems.id})`.mapWith(Number),
        units: sql<number>`coalesce(sum(${purchaseOrderItems.quantity}), 0)`.mapWith(Number),
      })
      .from(purchaseOrders)
      .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .innerJoin(purchaseOrderItems, eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id))
      .innerJoin(medicines, eq(medicines.id, purchaseOrderItems.medicineId))
      .innerJoin(pharmacies, eq(pharmacies.id, medicines.pharmacyId))
      .where(eq(purchaseOrders.organizationId, organizationId))
      .groupBy(purchaseOrders.id, suppliers.name, medicines.pharmacyId, pharmacies.name)
      .orderBy(desc(purchaseOrders.createdAt), asc(pharmacies.name));
  }

  /** Adds `quantity` to the line for this medicine, creating it if needed. */
  async addItem(orderId: string, medicineId: string, quantity: number, unitCost: number | null = null, tx: Executor = this.db) {
    await tx
      .insert(purchaseOrderItems)
      .values({ purchaseOrderId: orderId, medicineId, quantity, unitCost })
      .onConflictDoUpdate({
        target: [purchaseOrderItems.purchaseOrderId, purchaseOrderItems.medicineId],
        set: {
          quantity: sql`${purchaseOrderItems.quantity} + excluded.quantity`,
          unitCost: sql`coalesce(${purchaseOrderItems.unitCost}, excluded.unit_cost)`,
        },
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
        pharmacyId: purchaseOrders.pharmacyId,
        organizationId: purchaseOrders.organizationId, // set = group order (phase 15)
        supplierId: purchaseOrders.supplierId,
        supplierName: suppliers.name,
        note: purchaseOrders.note,
        itemCount: sql<number>`count(${purchaseOrderItems.id})`.mapWith(Number),
        totalUnits: sql<number>`coalesce(sum(${purchaseOrderItems.quantity}), 0)`.mapWith(Number),
        createdAt: purchaseOrders.createdAt,
        sentAt: purchaseOrders.sentAt,
        expectedAt: purchaseOrders.expectedAt,
        receivedAt: purchaseOrders.receivedAt,
        // sent, and the expected day (pharmacy-local) is already over
        late: sql<boolean>`(${purchaseOrders.status} = 'sent' and ${purchaseOrders.expectedAt} < ${pharmacyDayStart(purchaseOrders.pharmacyId, pharmacyToday(purchaseOrders.pharmacyId))})`,
      })
      .from(purchaseOrders)
      .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .leftJoin(purchaseOrderItems, eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id))
      .groupBy(purchaseOrders.id, suppliers.name)
      .$dynamic();
  }
}
