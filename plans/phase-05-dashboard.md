# Phase 5: Dashboard & rule-based alerts (weeks 5–6)

**Goal:** a useful dashboard with plain business rules. No ML yet.

## Backend ↔ frontend contract (agreed 2026-10-29)
All under `/api/pharmacies/:pharmacyId`, any member role, dates are UTC days like elsewhere. Sales = both sources, voided excluded. "Stock" = usable batches only (`batchIsUsable`), deleted medicines excluded.
```jsonc
// GET /dashboard/stats
{ "medicines": 8, "unitsInStock": 12345.5, "lowStock": 1, "outOfStock": 1,
  "expiringSoon": 2,                 // batches with qty > 0 expiring within expiryWarningDays (today included)
  "expired": 0,                      // batches with qty > 0 past expiry
  "salesToday": { "sales": 3, "units": 12 }, "salesLast7Days": { "sales": 40, "units": 300.5 },  // last 7 = today + 6 previous days
  "inventoryValue": { "value": 1520.4, "batchesWithoutCost": 5 },  // Σ qty × unit_cost over usable batches that have a cost
  "expiryWarningDays": 60 }
// GET /dashboard/top-sellers?days=30&limit=10   (days 1–365, limit 1–50; window = today + days-1 previous)
[{ "medicineId": "…", "name": "…", "units": 812.5 }]          // sorted by units desc
// GET /dashboard/movements?days=30
[{ "date": "2026-10-01", "in": 120, "out": 85.5 }]            // in = Σ positive movement qty, out = Σ |negative|; days without movements omitted
// GET /alerts
[{ "type": "out_of_stock" | "low_stock" | "expired" | "expiring",
   "severity": "critical" | "warning",                         // out_of_stock, expired = critical; low_stock, expiring = warning
   "medicineId": "…", "medicineName": "…",
   "stock": 0, "minStock": 10,                                  // medicine-level alerts
   "batchId": "…", "batchNumber": "…", "expiryDate": "2026-11-20", "quantity": 40, "days": 22 }]  // batch-level alerts; days < 0 = expired
// sorted: critical first, then expiring/expired by expiryDate, then medicine name
```
- `pharmacies.expiry_warning_days` int not null default 60, check 1–365. `PATCH /pharmacies/:id` (owner) accepts `expiryWarningDays`; `GET /pharmacies/:id` and `/auth/me` return it.
- Sales over 30 days chart reuses `GET /sales/summary?groupBy=day&from=…` (no medicineId), so no new endpoint.

## Backend (`dashboard/` module)
- [x] `GET /dashboard/stats` returns:
  - number of medicines, total units in stock
  - low-stock count (stock < `medicines.min_stock`; a medicine at 0 counts only as out of stock, not also low)
  - out-of-stock count
  - expiring-soon count (within `pharmacies.expiry_warning_days`, default 60)
  - sales today and over the last 7 days
- [x] `GET /dashboard/top-sellers?days=30&limit=10`
- [x] `GET /dashboard/movements?days=30`: daily in/out totals for a chart
- [x] `GET /alerts`: one list combining low stock, out of stock, expiring and expired, each with a severity. Fields that don't apply are omitted, not null.
- [x] Inventory value (Σ quantity × unit_cost) **only** counts batches that have `unit_cost`, and says how many batches it skipped
- [x] Add `expiry_warning_days` to `pharmacies` (migration `0006_expiry_warning_days`)
- Checked on the demo pharmacy: all 5 dashboard calls together take about 60 ms; alerts = expired M01AB, out-of-stock R06, expiring M01AE, low-stock N05B. Inventory value is 0 there because the seed gives batches no `unit_cost` (7 skipped).

Keep these as SQL aggregate queries; no extra tables or caching.

## Frontend (`/`, the home page after login; done 2026-10-29)
- [x] Stat cards along the top (colored icons; low/out/expiring numbers turn amber/red when non-zero)
- [x] Alerts list; each alert links to its medicine
- [x] Charts: sales over 30 days, top sellers, stock in/out. Pick one chart library (Recharts is the usual choice with React).
- [x] ~~Settings page~~ "Pharmacy settings" **dialog** (owner only; no new pages, see frontend CLAUDE.md): name, address, expiry warning days. Minimum stock per medicine is already in the medicine Edit dialog.
- [x] Replace the hard-coded `EXPIRY_WARNING_DAYS` (inventory badges, "expiring soon" card) with the pharmacy's setting
- Browser-tested on the demo pharmacy with a temporary owner: stats match the backend (8 medicines, 1 low, 1 out, 1 expiring + 1 expired, stock value 8,282.7); settings dialog 60 → 15 days drops the M01AE alert and the expiring count to 0, then back to 60. Also: app theme changed from grayscale to teal + colored charts (user request).

## Done when
Low-stock, out-of-stock and expiry alerts are correct on the demo pharmacy, and the dashboard loads in under 1 second.
