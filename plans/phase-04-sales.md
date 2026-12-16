# Phase 4: Sales & historical data (weeks 4–5)

**Goal:** dated, trustworthy sales history. This is what the forecasting model learns from.

## Backend (`sales/` module)
- [x] `POST /sales` with `{ items: [{ medicineId, quantity }] }`
  - one transaction: FEFO allocation (phase 3) → `sale_items` with batch ids → `sale` movements
  - fails as a whole if any item is short on stock
- [x] `GET /sales?from=&to=&medicineId=`: list (also `source=` and `page=`)
- [x] `GET /sales/summary?medicineId=&groupBy=day|week|month&from=&to=`: units sold per period, using SQL `date_trunc` (UTC, weeks start Monday, voided sales excluded)
- [x] Owner-only `POST /sales/:id/void`: reverses the sale with `return` movements. Never delete sales. (migration `0004_sale_void` adds `sales.voided_at`)

## CSV import
- [x] `POST /sales/import` (multipart upload, field `file`, max 5 MB; owner/pharmacist only)
- [x] Expected columns: `date, medicine, quantity` (one row per medicine per day; dates as `YYYY-MM-DD`)
- [x] Validate every row: date parses and isn't in the future; quantity is ≥ 0 with at most 2 decimals (the history is fractional); medicine exists. Not built: creating a missing medicine; an unknown medicine is a row error. Also rejected: duplicate date+medicine rows, and days that already have imported sales.
- [x] **Dry run first:** return `{ valid, errors: [{ row, message }] }` and only write after the user confirms
- [x] Imported sales get `source = 'import'` and **don't** reduce current batch stock (they're history, not today's stock)

### Kaggle dataset → demo pharmacy (`pnpm db:seed`, decided 2026-10-29)
The demo pharmacy comes from a seed script, not the importer, so a fresh database is demo-ready with one command:
- [x] `pnpm db:seed` (done and checked 2026-10-29: stock = sum of movements, imported sales have no movements, weekdays kept, totals within 0.02% of the CSV because of 2-decimal rounding): "Demo Pharmacy (example data)" owned by the existing user in `SEED_OWNER_EMAIL`, optional `pharmacist@demo.local` / `staff@demo.local` (only if `SEED_PASSWORD` is set), 8 medicines (one per ATC category), batches covering every badge state, and the `salesdaily.csv` history as `source='import'` sales **shifted by whole weeks so it ends yesterday**. Idempotent: only the demo pharmacy is recreated.
- [x] Importer check: a melted `date, medicine, quantity` export of the same CSV goes through the dry run with 0 errors (`test/sales.e2e-spec.ts`, skipped when the CSV is absent)

## Frontend (done 2026-10-29; dialogs, no extra pages)
- [x] **New sale** dialog on `/sales` (any medicine, up to 100 lines, medicines with no stock disabled) and on each medicine page (pre-selected). Stock comes out first-expiry-first on the backend.
- [x] `/sales`: history newest first, filters for from/to date and source (app / imported), pagination, items grouped per medicine, **Void** dialog (owner, app sales only)
- [x] **Import CSV** dialog on `/sales` (owner/pharmacist): one step, so the backend rejects the whole file if any row is wrong and the dialog lists the rows to fix
- [x] Weekly sales chart (last 12 months) on the medicine page
- Tested in the browser on the demo pharmacy: 2-line sale (FEFO skipped the expired M01AB batch), void (stock restored by +return movements), import with 3 bad rows (all listed, nothing written), valid import (case-insensitive header, ATC `r06`, 12.5 units), chart showing the winter peak for N02BE

## Data-quality notes
- A day with zero sales while the item was **out of stock** is not zero demand. Store enough to detect it later: stock movements already tell you when stock was 0.
- Don't fill missing dates with zeros at import time. The ML side decides how to treat them.

## Done when
Sales reduce the right batches, history imports cleanly with clear row errors, and daily/weekly/monthly totals are correct.
