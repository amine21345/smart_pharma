# Database

PostgreSQL 17, defined in a single file, `backend/src/db/schema.ts` (Drizzle ORM). Columns are snake_cased automatically (`casing: 'snake_case'`), and migrations live in `backend/drizzle/` (`0000_init` … `0015_anomalies`). This page was written by reading `schema.ts` on 2026-12-15. It lists 21 tables, including `anomalies` (phase 12, still in progress when this was written, so check `schema.ts` for later changes).

Conventions used throughout:
- Every `id` is a `uuid` primary key generated with `gen_random_uuid()`.
- `quantity` columns are `numeric(10,2)`, because the Kaggle history and partial packs are fractional.
- Money columns are `numeric(12,3)`, because TND counts millimes. Prices include tax.
- **Stock lives on `batches`, never on `medicines`.** Every change to `batches.quantity` inserts a `stock_movements` row in the same transaction.
- Every pharmacy-owned row reaches `pharmacies` either directly (`pharmacy_id`) or through its parent. Access always goes through `pharmacy_members`.

The diagrams are split by area so they stay readable. A table drawn without columns is defined in another diagram.

## 1. Access and catalog

```mermaid
erDiagram
    users {
        uuid id PK
        text email UK
        text password_hash "argon2, never returned"
        text full_name
        timestamptz created_at
    }
    pharmacies {
        uuid id PK
        text name
        text address
        int expiry_warning_days "1-365, default 60"
        text currency "ISO 4217, default TND"
        text timezone "IANA, default UTC"
        text tax_id
        text receipt_footer
        text_array payment_methods "default cash,card,other"
        numeric max_staff_discount_percent "0-100, default 10"
        bool safety_stock_from_range "default false"
        int last_receipt_number "row-locked counter"
        timestamptz created_at
    }
    pharmacy_members {
        uuid pharmacy_id PK, FK
        uuid user_id PK, FK
        member_role role "owner, pharmacist, staff"
        timestamptz created_at
    }
    medicines {
        uuid id PK
        uuid pharmacy_id FK
        text name
        text generic_name
        text atc_code "e.g. N02BE"
        text form
        text strength
        int min_stock
        int lead_time_days "1-90, default 7"
        numeric safety_stock "null = auto"
        timestamptz reorder_dismissed_at
        numeric selling_price "per pack, null = not for sale"
        numeric tax_rate "percent"
        text gtin "unique per pharmacy while not deleted"
        bool prescription_required
        int pack_size ">= 1"
        sell_by sell_by "unit, pack"
        timestamptz created_at
        timestamptz deleted_at "soft delete"
    }
    price_changes {
        uuid id PK
        uuid medicine_id FK
        numeric old_price
        numeric new_price
        numeric old_tax_rate
        numeric new_tax_rate
        uuid user_id FK
        timestamptz changed_at
    }
    users ||--o{ pharmacy_members : "is member"
    pharmacies ||--o{ pharmacy_members : "has members"
    pharmacies ||--o{ medicines : "sells"
    medicines ||--o{ price_changes : "price history"
    users |o--o{ price_changes : "changed by"
```

## 2. Stock: batches, movements, counts

```mermaid
erDiagram
    medicines ||--o{ batches : "stock per batch"
    batches {
        uuid id PK
        uuid medicine_id FK
        text batch_number "unique per medicine"
        date expiry_date
        numeric quantity ">= 0"
        numeric unit_cost
        text location "shelf, fridge..."
        timestamptz recalled_at "blocks sale and FEFO"
        text recall_note
        timestamptz received_at
    }
    stock_movements {
        uuid id PK
        uuid batch_id FK
        movement_type type "receive, sale, adjust, return, expire"
        numeric quantity "signed"
        uuid sale_id FK
        uuid user_id FK
        text note
        movement_category category "expired, damaged, recalled, lost, count, other"
        uuid stock_count_id FK
        timestamptz created_at
    }
    stock_counts {
        uuid id PK
        uuid pharmacy_id FK "one open count per pharmacy"
        stock_count_status status "open, approved, cancelled"
        text scope
        text note
        uuid created_by FK
        timestamptz created_at
        uuid closed_by FK
        timestamptz closed_at
    }
    stock_count_lines {
        uuid id PK
        uuid stock_count_id FK
        uuid batch_id FK "unique per count"
        numeric expected "snapshot when counted"
        numeric counted ">= 0"
        uuid counted_by FK
        timestamptz counted_at
        numeric adjusted "applied at approval"
    }
    batches ||--o{ stock_movements : "ledger"
    sales |o--o{ stock_movements : "caused by sale"
    stock_counts |o--o{ stock_movements : "count adjustment"
    pharmacies ||--o{ stock_counts : "counts"
    stock_counts ||--o{ stock_count_lines : "lines"
    batches ||--o{ stock_count_lines : "counted batch"
    users |o--o{ stock_movements : "by"
    users |o--o{ stock_counts : "created / closed by"
    users |o--o{ stock_count_lines : "counted by"
```

## 3. Sales, point of sale, returns

```mermaid
erDiagram
    sales {
        uuid id PK
        uuid pharmacy_id FK
        uuid user_id FK "null for imported history"
        timestamptz sold_at
        sale_source source "app, import"
        timestamptz voided_at
        numeric total
        numeric tax_total
        numeric discount
        int receipt_number "unique per pharmacy"
        text prescription_ref "reference only"
        uuid cash_session_id FK
        timestamptz created_at
    }
    sale_items {
        uuid id PK
        uuid sale_id FK
        uuid medicine_id FK
        uuid batch_id FK "null for imported history"
        numeric quantity "> 0"
        numeric unit_price "snapshot, numeric 12,4"
        numeric tax_rate
        numeric gross
        numeric discount
    }
    cash_sessions {
        uuid id PK
        uuid pharmacy_id FK
        uuid user_id FK "one open session per user"
        numeric opening_float
        timestamptz opened_at
        timestamptz closed_at
        numeric expected_cash
        numeric counted_cash
        text note
    }
    payments {
        uuid id PK
        uuid sale_id FK
        text method
        numeric amount "> 0"
    }
    sale_returns {
        uuid id PK
        uuid sale_id FK
        uuid user_id FK
        uuid cash_session_id FK
        text reason
        text refund_method
        numeric refund_amount
        timestamptz created_at
    }
    sale_return_items {
        uuid id PK
        uuid return_id FK
        uuid sale_item_id FK
        numeric quantity "> 0"
        bool restock
        numeric amount
    }
    pharmacies ||--o{ sales : "sales"
    pharmacies ||--o{ cash_sessions : "tills"
    cash_sessions |o--o{ sales : "POS sale in till"
    sales ||--|{ sale_items : "lines"
    medicines ||--o{ sale_items : "sold"
    batches |o--o{ sale_items : "FEFO batch"
    sales ||--o{ payments : "paid with"
    sales ||--o{ sale_returns : "returns"
    cash_sessions |o--o{ sale_returns : "refunded from till"
    sale_returns ||--|{ sale_return_items : "lines"
    sale_items ||--o{ sale_return_items : "returned line"
    users |o--o{ sales : "cashier"
    users |o--o{ cash_sessions : "cashier"
    users |o--o{ sale_returns : "by"
```

## 4. Forecasting, purchasing, audit, anomalies

```mermaid
erDiagram
    forecasts {
        uuid id PK
        uuid medicine_id FK
        int horizon_days "7, 14, 30"
        numeric predicted_units
        numeric low_units "p10"
        numeric high_units "p90"
        forecast_method method "model, baseline"
        jsonb drivers "top 3 contributions"
        text model_version
        date history_end_date
        timestamptz generated_at
    }
    suppliers {
        uuid id PK
        uuid pharmacy_id FK
        text name "unique per pharmacy"
        text phone
        text email
        timestamptz created_at
    }
    purchase_orders {
        uuid id PK
        uuid pharmacy_id FK
        uuid supplier_id FK "no action on delete"
        purchase_order_status status "draft, sent, received"
        text note
        uuid created_by FK
        timestamptz created_at
        timestamptz sent_at
        timestamptz received_at
    }
    purchase_order_items {
        uuid id PK
        uuid purchase_order_id FK
        uuid medicine_id FK "unique per order"
        numeric quantity "> 0"
        numeric unit_cost
        numeric received_quantity
        uuid batch_id FK "batch created on receive"
    }
    audit_log {
        uuid id PK
        uuid pharmacy_id FK
        uuid user_id FK
        text action "e.g. sale.void"
        text entity
        text entity_id
        jsonb before
        jsonb after
        timestamptz created_at
    }
    anomalies {
        uuid id PK
        uuid pharmacy_id FK
        uuid medicine_id FK "null = pharmacy-wide"
        date date "pharmacy-local day"
        anomaly_type type "sales_spike, sales_drop, outside_forecast, stock_loss, frequent_adjustments, stock_mismatch"
        numeric score
        jsonb details "reason in plain words"
        anomaly_status status "open, checked, dismissed"
        text note
        uuid checked_by FK
        timestamptz checked_at
        timestamptz created_at
    }
    medicines ||--o{ forecasts : "forecast per horizon"
    pharmacies ||--o{ suppliers : "suppliers"
    pharmacies ||--o{ purchase_orders : "orders"
    suppliers |o--o{ purchase_orders : "supplies"
    purchase_orders ||--o{ purchase_order_items : "lines"
    medicines ||--o{ purchase_order_items : "ordered"
    batches |o--o{ purchase_order_items : "received into"
    pharmacies ||--o{ audit_log : "trail"
    pharmacies ||--o{ anomalies : "flags"
    medicines |o--o{ anomalies : "about"
    users |o--o{ purchase_orders : "created by"
    users |o--o{ audit_log : "who"
    users |o--o{ anomalies : "checked by"
```

## Constraints worth knowing

| Table | Constraint | Why |
|---|---|---|
| `batches` | `quantity >= 0`, unique `(medicine_id, batch_number)` | Stock can never go negative. Stock changes go through `InventoryService.move`, which locks the batch row. |
| `sale_items` | `quantity > 0`, `unit_price` snapshot | A later price change never rewrites past sales. |
| `sales` | unique `(pharmacy_id, receipt_number)` | Receipt numbers have no gaps: the counter on `pharmacies` is row-locked inside the sale's transaction. |
| `cash_sessions` | partial unique `(pharmacy_id, user_id) where closed_at is null` | Each cashier has at most one open till. |
| `stock_counts` | partial unique `(pharmacy_id) where status = 'open'` | A pharmacy has at most one open count. |
| `medicines` | partial unique `(pharmacy_id, gtin) where deleted_at is null`, plus checks on price, tax, pack size, lead time and safety stock | Each barcode resolves to one live medicine. |
| `pharmacies` | `expiry_warning_days` between 1 and 365, currency matches `^[A-Z]{3}$`, staff discount between 0 and 100 | |
| `purchase_order_items` | unique `(purchase_order_id, medicine_id)`, `quantity > 0` | Accepting a suggestion twice adds to the existing line. |
| `anomalies` | unique `(pharmacy_id, medicine_id, date, type)` with nulls not distinct | Re-running detection never brings back a flag that was already resolved. |

**Delete behaviour.** Deleting a pharmacy cascades to everything it owns. Actor columns (`user_id`, `created_by`, `closed_by`, `counted_by`, `checked_by`) are set to null when a user is deleted, so history stays in place. Medicines that have history are soft-deleted (`deleted_at`). Sales are never deleted, only voided. `purchase_orders.supplier_id` uses `NO ACTION` rather than `RESTRICT`, so deleting a pharmacy still cascades cleanly.

**SQL helpers** (migration `0010`): `pharmacy_today(id)`, `medicine_today(id)` and `pharmacy_day_start(id, day)` give "today" in the pharmacy's timezone. A batch is usable when `expiry_date >= medicine_today(medicine_id)` and `recalled_at is null` (`batchIsUsable` in `schema.ts`).
