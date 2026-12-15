import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// Column names are snake_cased automatically (casing: 'snake_case' in drizzle.config.ts and db.module.ts).
const id = () => uuid().primaryKey().defaultRandom();
const createdAt = () =>
  timestamp({ withTimezone: true }).notNull().defaultNow();
// Fractional so partial packs (e.g. one strip) and the Kaggle history (3.67 units/day) fit.
const quantity = () => numeric({ precision: 10, scale: 2, mode: 'number' });
// Money has 3 decimals: TND counts millimes. Prices include tax (shelf prices).
const money = () => numeric({ precision: 12, scale: 3, mode: 'number' });
const taxRate = () => numeric({ precision: 5, scale: 2, mode: 'number' }); // percent, e.g. 7.00

export const sellBy = pgEnum('sell_by', ['unit', 'pack']);
export const memberRole = pgEnum('member_role', [
  'owner',
  'pharmacist',
  'staff',
]);
export const movementType = pgEnum('movement_type', [
  'receive',
  'sale',
  'adjust',
  'return',
  'expire',
  'transfer', // phase 15: - out of the sending pharmacy's batch, + into the receiving one's
]);
// Why stock was lost or corrected (write-offs, counts); null for receive/sale/return movements.
export const movementCategory = pgEnum('movement_category', [
  'expired',
  'damaged',
  'recalled',
  'lost',
  'count',
  'other',
]);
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
    currency: text().notNull().default('TND'), // ISO 4217
    timezone: text().notNull().default('UTC'), // IANA; "today" and day buckets use the pharmacy's day
    taxId: text(), // printed on receipts with name + address
    receiptFooter: text(),
    paymentMethods: text()
      .array()
      .notNull()
      .default(sql`'{cash,card,other}'`), // 'cash' is the till's cash
    maxStaffDiscountPercent: numeric({ precision: 5, scale: 2, mode: 'number' })
      .notNull()
      .default(10), // above it: owner/pharmacist only
    safetyStockFromRange: boolean().notNull().default(false), // auto safety stock = forecast high − point over the lead time (else 0.5 × 7-day forecast)
    lastReceiptNumber: integer().notNull().default(0), // receipt counter: incremented (row-locked) inside each sale's transaction, so no gaps
    organizationId: uuid().references(() => organizations.id, { onDelete: 'set null' }), // phase 15; null = a single pharmacy
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.organizationId),
    check(
      'pharmacies_expiry_warning_days_range',
      sql`${t.expiryWarningDays} between 1 and 365`,
    ),
    check('pharmacies_currency_iso', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'pharmacies_max_staff_discount_range',
      sql`${t.maxStaffDiscountPercent} between 0 and 100`,
    ),
  ],
);

/** The pharmacy's current date and day start (SQL functions from migration 0010). */
export const pharmacyToday = (pharmacyId: unknown) =>
  sql`pharmacy_today(${pharmacyId})`;
export const pharmacyDayStart = (pharmacyId: unknown, day: unknown) =>
  sql`pharmacy_day_start(${pharmacyId}, (${day})::date)`;

export const pharmacyMembers = pgTable(
  'pharmacy_members',
  {
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: memberRole().notNull(),
    emailDigest: boolean().notNull().default(false), // phase 14: daily email digest, opt-in per member
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.pharmacyId, t.userId] })],
);

export const medicines = pgTable(
  'medicines',
  {
    id: id(),
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    genericName: text(),
    atcCode: text(), // WHO ATC code, e.g. N02BE; links to the Kaggle categories
    form: text(), // tablet, syrup, injection...
    strength: text(), // "500 mg"
    minStock: integer().notNull().default(0), // low-stock alert threshold
    leadTimeDays: integer().notNull().default(7), // days from ordering to receiving, for replenishment
    safetyStock: quantity(), // null = auto (0.5 × 7-day forecast)
    shelfLifeDays: integer().notNull().default(730), // typical shelf life of a new delivery (assumption): caps suggestions
    reorderDismissedAt: timestamp({ withTimezone: true }), // suggestion hidden until a newer forecast
    // Stock and sale quantities are always in units; sellingPrice is per pack (unit price = price / packSize).
    sellingPrice: money(), // null = not priced yet: cannot be sold
    taxRate: taxRate().notNull().default(0),
    gtin: text(), // barcode
    prescriptionRequired: boolean().notNull().default(false),
    packSize: integer().notNull().default(1),
    sellBy: sellBy().notNull().default('unit'),
    createdAt: createdAt(),
    deletedAt: timestamp({ withTimezone: true }), // soft delete: medicines with stock/sales history are hidden, not removed
  },
  (t) => [
    index().on(t.pharmacyId, t.name),
    uniqueIndex('medicines_pharmacy_gtin')
      .on(t.pharmacyId, t.gtin)
      .where(sql`${t.deletedAt} is null`),
    check('medicines_selling_price_non_negative', sql`${t.sellingPrice} >= 0`),
    check('medicines_tax_rate_range', sql`${t.taxRate} between 0 and 100`),
    check('medicines_pack_size_positive', sql`${t.packSize} >= 1`),
    check(
      'medicines_lead_time_days_range',
      sql`${t.leadTimeDays} between 1 and 90`,
    ),
    check('medicines_safety_stock_non_negative', sql`${t.safetyStock} >= 0`),
    check(
      'medicines_shelf_life_days_range',
      sql`${t.shelfLifeDays} between 1 and 3650`,
    ),
  ],
);

// Stock lives here, per batch: each batch has its own expiry date and quantity.
export const batches = pgTable(
  'batches',
  {
    id: id(),
    medicineId: uuid()
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
    batchNumber: text().notNull(),
    expiryDate: date({ mode: 'string' }).notNull(),
    quantity: quantity().notNull().default(0),
    unitCost: numeric({ precision: 10, scale: 2 }),
    location: text(), // free text: shelf, fridge, back store (for picking and counting)
    recalledAt: timestamp({ withTimezone: true }), // recalled: blocked from sale and FEFO until written off / returned
    recallNote: text(),
    receivedAt: createdAt(),
  },
  (t) => [
    unique().on(t.medicineId, t.batchNumber),
    index().on(t.expiryDate),
    check('batches_quantity_non_negative', sql`${t.quantity} >= 0`),
  ],
);

/**
 * A batch is usable (sellable, counted as stock) until the end of its expiry day, in the pharmacy's
 * timezone, unless it was recalled. Raw-SQL queries (dashboard) repeat this rule: keep them in sync.
 */
export const batchIsUsable = sql`(${batches.expiryDate} >= medicine_today(${batches.medicineId}) and ${batches.recalledAt} is null)`;

export const sales = pgTable(
  'sales',
  {
    id: id(),
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }), // null for CSV-imported history
    soldAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    source: saleSource().notNull().default('app'),
    voidedAt: timestamp({ withTimezone: true }), // sales are never deleted; a void puts the stock back
    total: money(), // what the customer paid, tax included; null for imported history
    taxTotal: money(),
    discount: money(), // all discounts on the sale (line + total), already taken out of `total`
    receiptNumber: integer(), // sequential per pharmacy; null for imported history
    prescriptionRef: text(), // only the reference, never medical details
    cashSessionId: uuid().references(() => cashSessions.id, {
      onDelete: 'set null',
    }), // POS sales: the cashier's open till
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.pharmacyId, t.soldAt),
    unique().on(t.pharmacyId, t.receiptNumber),
    index().on(t.cashSessionId),
  ],
);

export const saleItems = pgTable(
  'sale_items',
  {
    id: id(),
    saleId: uuid()
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    // cascade only fires when a whole pharmacy is deleted: medicines with sales are soft-deleted
    medicineId: uuid()
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
    batchId: uuid().references(() => batches.id, { onDelete: 'cascade' }), // null for CSV-imported history (no batch known)
    quantity: quantity().notNull(),
    // Snapshot at sale time, per unit (pack price / pack size), tax included: later price changes never rewrite history.
    unitPrice: numeric({ precision: 12, scale: 4, mode: 'number' }),
    taxRate: taxRate(),
    // Gross = quantity × unitPrice; discount = its share of line + sale discounts. Paid = gross - discount (refunds use it).
    gross: money(),
    discount: money(),
  },
  // sale_id / batch_id indexes: cascades and "items of this sale" would otherwise scan the whole table
  (t) => [
    index().on(t.medicineId),
    index().on(t.saleId),
    index().on(t.batchId),
    check('sale_items_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

export const priceChanges = pgTable(
  'price_changes',
  {
    id: id(),
    medicineId: uuid()
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
    oldPrice: money(),
    newPrice: money(),
    oldTaxRate: taxRate(),
    newTaxRate: taxRate(),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    changedAt: createdAt(),
  },
  (t) => [index().on(t.medicineId, t.changedAt)],
);

// A cashier's till: every POS sale and cash refund belongs to the open session of its user.
export const cashSessions = pgTable(
  'cash_sessions',
  {
    id: id(),
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    openingFloat: money().notNull(),
    openedAt: createdAt(),
    closedAt: timestamp({ withTimezone: true }), // closed sessions can't change
    expectedCash: money(), // float + cash taken - cash refunded, frozen at close
    countedCash: money(),
    note: text(),
  },
  (t) => [
    uniqueIndex('cash_sessions_one_open_per_user')
      .on(t.pharmacyId, t.userId)
      .where(sql`${t.closedAt} is null`),
    index().on(t.pharmacyId, t.openedAt),
    check(
      'cash_sessions_opening_float_non_negative',
      sql`${t.openingFloat} >= 0`,
    ),
  ],
);

// What the customer paid with. A POS sale is complete only when its payments add up to its total.
export const payments = pgTable(
  'payments',
  {
    id: id(),
    saleId: uuid()
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    method: text().notNull(), // one of pharmacies.payment_methods at the time of sale
    amount: money().notNull(), // applied amount: cash given minus change
  },
  (t) => [
    index().on(t.saleId),
    check('payments_amount_positive', sql`${t.amount} > 0`),
  ],
);

// Partial returns of an app sale. Restocked units go back to their batch with a `return` movement;
// unsellable ones (opened, damaged) never re-enter stock.
export const saleReturns = pgTable(
  'sale_returns',
  {
    id: id(),
    saleId: uuid()
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    cashSessionId: uuid().references(() => cashSessions.id, {
      onDelete: 'set null',
    }),
    reason: text().notNull(),
    refundMethod: text().notNull(),
    refundAmount: money().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.saleId), index().on(t.cashSessionId)],
);

export const saleReturnItems = pgTable(
  'sale_return_items',
  {
    id: id(),
    returnId: uuid()
      .notNull()
      .references(() => saleReturns.id, { onDelete: 'cascade' }),
    saleItemId: uuid()
      .notNull()
      .references(() => saleItems.id, { onDelete: 'cascade' }),
    quantity: quantity().notNull(),
    restock: boolean().notNull(),
    amount: money().notNull(), // refunded for this line
  },
  (t) => [
    index().on(t.returnId),
    index().on(t.saleItemId),
    check('sale_return_items_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

export const forecastMethod = pgEnum('forecast_method', ['model', 'baseline']);

// One generate = one row per horizon, all with the same generatedAt. "Latest" = max(generatedAt).
export const forecasts = pgTable(
  'forecasts',
  {
    id: id(),
    medicineId: uuid()
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
    horizonDays: integer().notNull(),
    predictedUnits: numeric({
      precision: 10,
      scale: 2,
      mode: 'number',
    }).notNull(),
    lowUnits: quantity(), // p10–p90 range from ml-service; null for forecasts made before phase 11
    highUnits: quantity(),
    method: forecastMethod().notNull(),
    drivers: jsonb().$type<{ label: string; units: number }[]>(), // top model contributions; [] for the baseline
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
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    phone: text(),
    email: text(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.pharmacyId, t.name)],
);

export const purchaseOrderStatus = pgEnum('purchase_order_status', [
  'draft',
  'sent',
  'received',
]);

// Created only from accepted replenishment suggestions; nothing is ordered automatically.
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: id(),
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    supplierId: uuid().references(() => suppliers.id), // no action, not restrict: checked at statement end, so deleting a pharmacy cascades cleanly
    // phase 15 group order: set = lines may belong to any pharmacy of the org (delivery split); pharmacyId = the lead pharmacy
    organizationId: uuid().references(() => organizations.id, { onDelete: 'set null' }),
    status: purchaseOrderStatus().notNull().default('draft'),
    note: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    sentAt: timestamp({ withTimezone: true }),
    expectedAt: timestamp({ withTimezone: true }), // set on send: sentAt + the longest promised lead time among its lines
    receivedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.pharmacyId, t.createdAt), index().on(t.organizationId)],
);

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: id(),
    purchaseOrderId: uuid()
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    medicineId: uuid()
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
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
    batchId: uuid()
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    type: movementType().notNull(),
    quantity: quantity().notNull(), // signed: + into stock, - out of stock
    saleId: uuid().references(() => sales.id, { onDelete: 'set null' }),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    note: text(),
    category: movementCategory(),
    stockCountId: uuid().references(() => stockCounts.id, {
      onDelete: 'set null',
    }), // the approved count that made this adjustment
    transferId: uuid().references(() => transfers.id, { onDelete: 'set null' }), // phase 15: both halves of a transfer
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.batchId, t.createdAt),
    index().on(t.saleId),
    index().on(t.stockCountId),
    index().on(t.transferId),
  ],
);

// Who changed what, for sensitive actions. Written by the services in the change's own transaction;
// the API has no route to edit or delete entries.
export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    action: text().notNull(), // e.g. 'medicine.price', 'sale.void', 'stock.write_off' (see audit.service.ts)
    entity: text().notNull(), // 'medicine', 'sale', 'batch', 'stock_count', 'member', 'purchase_order', 'pharmacy'
    entityId: text(),
    before: jsonb(),
    after: jsonb(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.pharmacyId, t.createdAt),
    index().on(t.pharmacyId, t.entity, t.entityId),
  ],
);

export const stockCountStatus = pgEnum('stock_count_status', [
  'open',
  'approved',
  'cancelled',
]);

// Physical inventory. Lines are snapshotted when counted (expected = batch quantity at that moment),
// so sales made during the count are not mistaken for losses. Approved/cancelled counts never change.
export const stockCounts = pgTable(
  'stock_counts',
  {
    id: id(),
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    status: stockCountStatus().notNull().default('open'),
    scope: text().notNull(), // human description: "Full count", "Location: fridge", ...
    note: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    closedBy: uuid().references(() => users.id, { onDelete: 'set null' }), // approved or cancelled by
    closedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('stock_counts_one_open_per_pharmacy')
      .on(t.pharmacyId)
      .where(sql`${t.status} = 'open'`),
    index().on(t.pharmacyId, t.createdAt),
  ],
);

export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: id(),
    stockCountId: uuid()
      .notNull()
      .references(() => stockCounts.id, { onDelete: 'cascade' }),
    batchId: uuid()
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
    expected: quantity(), // batch quantity when the line was counted; null until counted
    counted: quantity(),
    countedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    countedAt: timestamp({ withTimezone: true }),
    adjusted: quantity(), // applied at approval (counted − expected, never taking stock below 0)
  },
  (t) => [
    unique().on(t.stockCountId, t.batchId),
    index().on(t.batchId),
    check('stock_count_lines_counted_non_negative', sql`${t.counted} >= 0`),
  ],
);

export const anomalyType = pgEnum('anomaly_type', [
  'sales_spike',
  'sales_drop',
  'outside_forecast',
  'stock_loss', // large negative adjust/expire for one medicine on one day
  'frequent_adjustments', // pharmacy-wide: many negative adjustments on one day
  'stock_mismatch', // batch quantity ≠ sum of its movements (a bug check)
]);
export const anomalyStatus = pgEnum('anomaly_status', [
  'open',
  'checked',
  'dismissed',
]);

// "Worth checking" flags (plans/phase-12-anomaly-detection.md): a prompt to look, never proof of an error.
// Re-running detection inserts with on conflict do nothing, so a resolved flag never comes back.
export const anomalies = pgTable(
  'anomalies',
  {
    id: id(),
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    medicineId: uuid().references(() => medicines.id, { onDelete: 'cascade' }), // null for pharmacy-wide checks
    date: date({ mode: 'string' }).notNull(), // pharmacy-local day the flag is about
    type: anomalyType().notNull(),
    score: numeric({ precision: 10, scale: 2, mode: 'number' }).notNull(), // how unusual (robust z, or distance outside the band)
    details: jsonb().$type<{ reason: string } & Record<string, unknown>>().notNull(), // reason = plain words for the UI
    status: anomalyStatus().notNull().default('open'),
    note: text(),
    checkedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    checkedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique()
      .on(t.pharmacyId, t.medicineId, t.date, t.type)
      .nullsNotDistinct(),
    index().on(t.medicineId, t.date),
  ],
);

// What a supplier sells and on what terms (plans/phase-13-supplier-intelligence.md). Quantities are in units, like stock.
export const supplierProducts = pgTable(
  'supplier_products',
  {
    id: id(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    medicineId: uuid()
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
    unitPrice: money().notNull(), // per unit
    leadTimeDays: integer().notNull(), // promised: days from sending the order to delivery
    minOrderQuantity: integer().notNull().default(1), // units
    packSize: integer().notNull().default(1), // units per pack: orders are whole packs
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.supplierId, t.medicineId),
    index().on(t.medicineId),
    check('supplier_products_unit_price_non_negative', sql`${t.unitPrice} >= 0`),
    check(
      'supplier_products_lead_time_days_range',
      sql`${t.leadTimeDays} between 1 and 90`,
    ),
    check('supplier_products_moq_positive', sql`${t.minOrderQuantity} >= 1`),
    check('supplier_products_pack_size_positive', sql`${t.packSize} >= 1`),
  ],
);

// Nightly jobs (plans/phase-14-automation.md): one row per pharmacy per job, written when the job ends.
export const jobRunStatus = pgEnum('job_run_status', ['ok', 'failed']);
export const jobRuns = pgTable(
  'job_runs',
  {
    id: id(),
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    job: text().notNull(), // 'refresh_forecasts' | 'detect_anomalies' | 'live_accuracy'
    startedAt: timestamp({ withTimezone: true }).notNull(),
    finishedAt: timestamp({ withTimezone: true }).notNull(),
    status: jobRunStatus().notNull(),
    counts: jsonb().$type<Record<string, unknown>>(), // what the job returned, e.g. { refreshed, failed }
    error: text(),
  },
  (t) => [index().on(t.pharmacyId, t.startedAt)],
);

// Unread alert badge: the critical alerts a member saw when they last opened the alerts.
// Alerts are computed, not stored, so "new" = a current critical alert whose key isn't in seenKeys.
export const alertReads = pgTable(
  'alert_reads',
  {
    pharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    seenKeys: text().array().notNull(),
  },
  (t) => [primaryKey({ columns: [t.pharmacyId, t.userId] })],
);

// Multi-pharmacy organizations (plans/phase-15-multi-pharmacy.md). Org roles sit on top of the per-pharmacy
// roles: org_viewer reads every pharmacy of the org, org_admin also attaches pharmacies, adds members, groups orders.
export const orgRole = pgEnum('org_role', ['org_admin', 'org_viewer']);

export const organizations = pgTable('organizations', {
  id: id(),
  name: text().notNull(),
  createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

export const organizationMembers = pgTable(
  'organization_members',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: orgRole().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] }), index().on(t.userId)],
);

export const transferStatus = pgEnum('transfer_status', ['requested', 'shipped', 'received', 'cancelled']);

// Stock moved between two pharmacies of one org: requested by the receiver, `transfer` -qty out of one batch
// at ship, +qty into a batch with the same number and expiry at receive.
export const transfers = pgTable(
  'transfers',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    fromPharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    toPharmacyId: uuid()
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    fromMedicineId: uuid()
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
    toMedicineId: uuid()
      .notNull()
      .references(() => medicines.id, { onDelete: 'cascade' }),
    quantity: quantity().notNull(),
    status: transferStatus().notNull().default('requested'),
    note: text(),
    // set at ship: the batch it left, snapshotted so the receiver gets the same number, expiry and cost
    fromBatchId: uuid().references(() => batches.id, { onDelete: 'set null' }),
    batchNumber: text(),
    expiryDate: date({ mode: 'string' }),
    unitCost: numeric({ precision: 10, scale: 2 }),
    toBatchId: uuid().references(() => batches.id, { onDelete: 'set null' }), // set at receive
    requestedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    shippedAt: timestamp({ withTimezone: true }),
    receivedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.fromPharmacyId, t.createdAt),
    index().on(t.toPharmacyId, t.createdAt),
    index().on(t.organizationId, t.createdAt),
    index().on(t.fromMedicineId),
    index().on(t.toMedicineId),
    check('transfers_quantity_positive', sql`${t.quantity} > 0`),
    check('transfers_two_pharmacies', sql`${t.fromPharmacyId} <> ${t.toPharmacyId}`),
  ],
);
