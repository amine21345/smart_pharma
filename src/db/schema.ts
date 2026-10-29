import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// Column names are snake_cased automatically (casing: 'snake_case' in drizzle.config.ts and db.module.ts).
const id = () => uuid().primaryKey().defaultRandom();
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
// Fractional so partial packs (e.g. one strip) and the Kaggle history (3.67 units/day) fit.
const quantity = () => numeric({ precision: 10, scale: 2, mode: 'number' });

export const memberRole = pgEnum('member_role', ['owner', 'pharmacist', 'staff']);
export const movementType = pgEnum('movement_type', ['receive', 'sale', 'adjust', 'return', 'expire']);
// 'import' = historical sales from CSV: kept for forecasting, never touches batch stock.
export const saleSource = pgEnum('sale_source', ['app', 'import']);

export const users = pgTable('users', {
  id: id(),
  email: text().notNull().unique(),
  passwordHash: text().notNull(),
  fullName: text().notNull(),
  createdAt: createdAt(),
});

export const pharmacies = pgTable(
  'pharmacies',
  {
    id: id(),
    name: text().notNull(),
    address: text(),
    expiryWarningDays: integer().notNull().default(60), // "expiring soon" = expires within this many days
    createdAt: createdAt(),
  },
  (t) => [check('pharmacies_expiry_warning_days_range', sql`${t.expiryWarningDays} between 1 and 365`)],
);

export const pharmacyMembers = pgTable(
  'pharmacy_members',
  {
    pharmacyId: uuid().notNull().references(() => pharmacies.id, { onDelete: 'cascade' }),
    userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: memberRole().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.pharmacyId, t.userId] })],
);

export const medicines = pgTable(
  'medicines',
  {
    id: id(),
    pharmacyId: uuid().notNull().references(() => pharmacies.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    genericName: text(),
    atcCode: text(), // WHO ATC code, e.g. N02BE; links to the Kaggle categories
    form: text(), // tablet, syrup, injection...
    strength: text(), // "500 mg"
    minStock: integer().notNull().default(0), // low-stock alert threshold
    leadTimeDays: integer().notNull().default(7), // days from ordering to receiving, for replenishment
    safetyStock: quantity(), // null = auto (0.5 × 7-day forecast)
    reorderDismissedAt: timestamp({ withTimezone: true }), // suggestion hidden until a newer forecast
    createdAt: createdAt(),
    deletedAt: timestamp({ withTimezone: true }), // soft delete: medicines with stock/sales history are hidden, not removed
  },
  (t) => [
    index().on(t.pharmacyId, t.name),
    check('medicines_lead_time_days_range', sql`${t.leadTimeDays} between 1 and 90`),
    check('medicines_safety_stock_non_negative', sql`${t.safetyStock} >= 0`),
  ],
);

// Stock lives here, per batch: each batch has its own expiry date and quantity.
export const batches = pgTable(
  'batches',
  {
    id: id(),
    medicineId: uuid().notNull().references(() => medicines.id, { onDelete: 'cascade' }),
    batchNumber: text().notNull(),
    expiryDate: date({ mode: 'string' }).notNull(),
    quantity: quantity().notNull().default(0),
    unitCost: numeric({ precision: 10, scale: 2 }),
    receivedAt: createdAt(),
  },
  (t) => [
    unique().on(t.medicineId, t.batchNumber),
    index().on(t.expiryDate),
    check('batches_quantity_non_negative', sql`${t.quantity} >= 0`),
  ],
);

/** A batch is usable (sellable, counted as stock) until the end of its expiry day. */
export const batchIsUsable = sql`${batches.expiryDate} >= current_date`;

export const sales = pgTable(
  'sales',
  {
    id: id(),
    pharmacyId: uuid().notNull().references(() => pharmacies.id, { onDelete: 'cascade' }),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }), // null for CSV-imported history
    soldAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    source: saleSource().notNull().default('app'),
    voidedAt: timestamp({ withTimezone: true }), // sales are never deleted; a void puts the stock back
    createdAt: createdAt(),
  },
  (t) => [index().on(t.pharmacyId, t.soldAt)],
);

export const saleItems = pgTable(
  'sale_items',
  {
    id: id(),
    saleId: uuid().notNull().references(() => sales.id, { onDelete: 'cascade' }),
    // cascade only fires when a whole pharmacy is deleted: medicines with sales are soft-deleted
    medicineId: uuid().notNull().references(() => medicines.id, { onDelete: 'cascade' }),
    batchId: uuid().references(() => batches.id, { onDelete: 'cascade' }), // null for CSV-imported history (no batch known)
    quantity: quantity().notNull(),
    unitPrice: numeric({ precision: 10, scale: 2 }),
  },
  // sale_id / batch_id indexes: cascades and "items of this sale" would otherwise scan the whole table
  (t) => [
    index().on(t.medicineId),
    index().on(t.saleId),
    index().on(t.batchId),
    check('sale_items_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

export const forecastMethod = pgEnum('forecast_method', ['model', 'baseline']);

// One generate = one row per horizon, all with the same generatedAt. "Latest" = max(generatedAt).
export const forecasts = pgTable(
  'forecasts',
  {
    id: id(),
    medicineId: uuid().notNull().references(() => medicines.id, { onDelete: 'cascade' }),
    horizonDays: integer().notNull(),
    predictedUnits: numeric({ precision: 10, scale: 2, mode: 'number' }).notNull(),
    method: forecastMethod().notNull(),
    modelVersion: text(), // null when the ml-service used its baseline
    historyEndDate: date({ mode: 'string' }).notNull(), // last day of sales sent; forecast covers the days after
    generatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [index().on(t.medicineId, t.generatedAt)],
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: id(),
    pharmacyId: uuid().notNull().references(() => pharmacies.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    phone: text(),
    email: text(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.pharmacyId, t.name)],
);

export const purchaseOrderStatus = pgEnum('purchase_order_status', ['draft', 'sent', 'received']);

// Created only from accepted replenishment suggestions; nothing is ordered automatically.
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: id(),
    pharmacyId: uuid().notNull().references(() => pharmacies.id, { onDelete: 'cascade' }),
    supplierId: uuid().references(() => suppliers.id), // no action, not restrict: checked at statement end, so deleting a pharmacy cascades cleanly
    status: purchaseOrderStatus().notNull().default('draft'),
    note: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    sentAt: timestamp({ withTimezone: true }),
    receivedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.pharmacyId, t.createdAt)],
);

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: id(),
    purchaseOrderId: uuid().notNull().references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    medicineId: uuid().notNull().references(() => medicines.id, { onDelete: 'cascade' }),
    quantity: quantity().notNull(),
    unitCost: numeric({ precision: 10, scale: 2, mode: 'number' }),
    receivedQuantity: quantity(), // set on receive; may differ from quantity
    batchId: uuid().references(() => batches.id, { onDelete: 'set null' }), // the batch the receive created or topped up
  },
  (t) => [
    unique().on(t.purchaseOrderId, t.medicineId),
    index().on(t.medicineId),
    check('purchase_order_items_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

// Ledger of every stock change. Update batches.quantity in the same transaction as the insert.
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: id(),
    batchId: uuid().notNull().references(() => batches.id, { onDelete: 'cascade' }),
    type: movementType().notNull(),
    quantity: quantity().notNull(), // signed: + into stock, - out of stock
    saleId: uuid().references(() => sales.id, { onDelete: 'set null' }),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.batchId, t.createdAt), index().on(t.saleId)],
);
