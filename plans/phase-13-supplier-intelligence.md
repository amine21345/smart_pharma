# Phase 13: Supplier intelligence (V3)

**Goal:** know what each supplier charges and how fast they really deliver, and let replenishment use it.

Phase 9 already has suppliers and purchase orders (draft → sent → received). This phase adds what they know.

## Catalog per supplier
- [x] `supplier_products`: supplier, medicine, unit price, promised lead time (days), minimum order quantity, pack size, active. Unique (supplier, medicine).
- [x] Supplier dialog: list and edit their products and prices (still modals, no new pages)

## Measured reliability
- [x] `purchase_orders.expected_at` = sent_at + promised lead time (the longest among its lines)
- [x] Actual lead time = received_at − sent_at. Per supplier: median lead time, on-time rate, number of orders received
- [x] Sent orders past `expected_at` show as "late" on the Orders page and in the dashboard alerts

## Smarter suggestions (phase 9 formula, extended)
- [x] Lead time from the chosen supplier: measured median if ≥ 3 received orders, else the promised one, else the medicine's `lead_time_days`
- [x] Round the order up to the pack size and up to the MOQ, and show the rounding in the "Why?" row
- [x] Compare suppliers per suggestion: price, lead time, on-time rate. Pre-select the cheapest one that arrives before the predicted stockout.
- [x] Expiry-aware cap: don't suggest more than the forecast can sell before a typical shelf life (an editable assumption per medicine)

## ML (only if the data supports it)
- [x] Delivery delay prediction needs many received orders. Below about 50 per supplier, stay with the measured median and say why. Don't train on invented deliveries.

## Decisions taken while building (2026-12-15)
- **Schema** (migration `0016_supplier_intelligence`): `supplier_products` (unit price per unit, 3 decimals like other money; promised lead time 1–90 days; MOQ and pack size in units, default 1; `active`; unique (supplier, medicine); deleted with its supplier or medicine), `purchase_orders.expected_at`, `medicines.shelf_life_days` (default 730, 1–3650: the editable shelf-life assumption, in the medicine dialog).
- **Expected date** is set on send: sent_at + the longest promised lead time among its lines. A line with no catalog row for the order's supplier (or an order with no supplier) uses the medicine's own `lead_time_days`, so every order sent from now on has one. Orders sent before 0016 have none and are never late.
- **Days are pharmacy-local:** measured lead time = received day − sent day; on time = received on or before the expected day; late = still `sent` once the expected day is over. A delivery a few hours past sent + N × 24 h isn't late.
- **Supplier stats** are per supplier (any medicine), over its received orders: `GET /suppliers` adds `ordersReceived`, `medianLeadDays`, `onTimeRate` (0–1; orders without an expected date left out, `null` when none). The measured median replaces the promise from 3 received orders, rounded up to whole days, at least 1.
- **Formula order:** needed = phase 9 formula → `min(needed, shelfLifeCap)` → up to whole packs → up to the MOQ (itself rounded to whole packs). Rounding wins over the cap: an order can't be smaller than a pack or the MOQ. Cap = floor(forecast units over `shelfLifeDays`), the 30-day rate extrapolated beyond 30 days; no forecast, no cap.
- **Supplier choice:** each active catalog row gets its own full calculation (its lead time changes usable stock and lead demand; its pack and MOQ the rounding). Pre-selected = the cheapest whose lead time ≤ the stockout's day count (any of them with no stockout within 30 days); if none arrives in time, the fastest. Ties: faster, then name. The row's main numbers are the pre-selected supplier's, and the Accept dialog pre-selects it.
- **No catalog row** for a medicine → exactly phase 9 (`supplierId: null`, `suppliers: []`, `leadTimeSource: "medicine"`, pack and MOQ 1). The demo seed needed no change.
- **Accept with a supplier** fills the order line's unit cost from the catalog price when the line has none yet.
- **Late alerts:** `GET /alerts` adds `late_order` (warning), one per line of a late order, with `orderId`, `supplierName`, `quantity`, `expectedDate`, `days` late. `GET /purchase-orders` returns `expectedAt` and `late`.
- **Delay prediction** is not trained. The Suppliers card says it needs about 50 received orders per supplier and that the measured median is used until then.
- **UI:** each supplier row on the Orders page has a "Products (n)" dialog (everyone can view; owner/pharmacist add, edit, deactivate, remove in nested dialogs) and shows orders received, median lead time and on-time rate. "Why?" shows the lead-time source, needed → cap → rounding, and a supplier comparison (price, lead time, on-time rate, in time?, quantity, cost).
- **Endpoints** (writes: owner, pharmacist): `GET|POST /suppliers/:id/products`, `PATCH|DELETE /suppliers/:id/products/:productId`. 409 = medicine already in that catalog, 404 = supplier or medicine not in this pharmacy.
- Tests: `replenishment.service.spec.ts` (rounding, lead-time choice, cap, supplier pre-selection, list with suppliers), `test/supplier-intelligence.e2e-spec.ts` (catalog CRUD and scoping, promised → measured lead time, pack rounding, cap, catalog price on accept, expected date on send, late on the Orders list and in alerts).
- Not done: the order detail page doesn't show the expected date yet (another phase was editing it); the Orders page makes one catalog request per supplier.

## Done when
Suggestions use real per-supplier lead times and pack/MOQ rounding, and the Orders page shows late deliveries and supplier reliability.
