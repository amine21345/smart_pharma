# Phase 9: Smart replenishment (weeks 10–11)

**Goal:** suggest when and how much to reorder, show why, and let staff decide.

## The calculation (plain arithmetic, not ML)
```
usable_stock    = Σ batch qty where expiry_date > today + lead_time_days
lead_demand     = forecast units over lead_time_days (interpolate between the 7/14/30-day forecasts)
safety_stock    = configurable, default = 0.5 × weekly forecast
target_stock    = lead_demand + safety_stock
suggested_order = max(0, ceil(target_stock − usable_stock))
```
- [x] Per-medicine settings: `lead_time_days` (default 7) and `safety_stock` (override)
- [x] Unit tests for the formula, including edge cases: no forecast, expired batches, stock already above target

## Extra flags
- [x] **Stockout risk:** the forecast says usable stock runs out within the horizon → show the expected date
- [x] **Expiry risk:** a batch will likely expire before it sells (qty > forecast demand until its expiry)

## Suppliers & purchase orders (deferred from phase 2)
- [x] Tables: `suppliers`, `purchase_orders` (status `draft` / `sent` / `received`), `purchase_order_items`
- [x] Receiving a PO creates batches through `InventoryService.move` (phase 3)

## Workflow
- [x] `GET /replenishment`: list of suggestions with all inputs (forecast, usable stock, lead time, safety stock) so the reasoning is visible
- [x] Staff can accept, adjust the quantity, or dismiss each suggestion
- [x] Accepted suggestions → **draft** purchase order. **Nothing is ordered automatically.**

Backend done 2026-10-29: modules `replenishment/` and `purchase-orders/` (suppliers + POs), migrations `0007_replenishment`, `0008_po_supplier_no_action` (supplier FK is NO ACTION, not RESTRICT, so deleting a pharmacy cascades cleanly). `InventoryService.receive` takes an optional `tx` so a PO receive is one transaction. Tests: `replenishment.service.spec.ts` (formula, interpolation, FEFO simulation, edge cases: no forecast, expired batches, stock above target, float noise) and `test/replenishment.e2e-spec.ts` (full draft → sent → received flow, scoping, roles). Demo pharmacy: refresh-forecasts 8/8 in 0.6 s, list in ~0.1 s; R06 (out) → order 30, N05B (stockout in 3 days) → 57, M01AE expiry risk 65.7 units.

## Frontend
- [x] `/replenishment`: table showing medicine, usable stock, forecast, suggested quantity, a "why" expander, and accept/edit/dismiss
- [x] `/purchase-orders`: drafts → mark sent → mark received (enter batch numbers and expiry dates)

## Backend ↔ frontend contract (agreed 2026-10-29)
All under `/api/pharmacies/:pharmacyId`. Any member unless a role is given. Days are UTC dates like elsewhere. 404 = not in this pharmacy, 409 = wrong PO status / supplier in use / duplicate name.

Decisions beyond the formula above:
- **On order counts.** `suggested = max(0, ceil(target − usableStock − onOrder))`, where `onOrder` = Σ quantity on `draft` + `sent` POs. Accepting a suggestion therefore drops it to 0, so nothing gets ordered twice.
- **Forecast = latest saved one** (phase 8); the list never calls ml-service. `POST /replenishment/refresh-forecasts` regenerates them all. No forecast → `leadDemand` 0, auto safety stock 0, `forecast: null`.
- **Interpolation:** cumulative demand D(7)=units7, D(14)=units14, D(30)=units30, D(0)=0, linear in between, beyond 30 days `units30 × L/30`.
- **Flags come from one day-by-day simulation** (day 1 = today, 30-day horizon for stockout, up to 365 days for expiry): each day's demand comes out of the batch that expires first (FEFO); a batch is thrown away after its expiry day. Stockout = the day stock hits 0. Expiry risk = units still left in a batch after its expiry day.
- **Dismiss** hides a suggestion until a newer forecast is generated for that medicine (or until restored).

```jsonc
// Medicines: new fields on GET list/detail; POST and PATCH accept them
{ "leadTimeDays": 7,          // int 1–90, default 7
  "safetyStock": null }       // number ≥ 0, 2 decimals; null = auto (0.5 × 7-day forecast). PATCH null clears the override

// GET /replenishment   sorted: stockout soonest first, then suggestedQuantity desc, then name
[{ "medicineId": "…", "medicineName": "…", "atcCode": "N02BE",
   "stockNow": 140,           // usable today
   "usableStock": 120,        // batches expiring after today + leadTimeDays (what's left when the order arrives)
   "onOrder": 0,              // draft + sent POs
   "leadTimeDays": 7,
   "forecast": { "generatedAt": "…", "historyEnd": "2026-10-28", "method": "model" | "baseline",
                 "units7": 35.2, "units14": 70.1, "units30": 150.4 } | null,
   "leadDemand": 35.2,
   "safetyStock": 17.6, "safetyStockSource": "auto" | "override",
   "targetStock": 52.8,
   "suggestedQuantity": 0,    // integer
   "stockout": { "date": "2026-11-12", "days": 14 } | null,                // within 30 days
   "expiryRisk": [{ "batchId": "…", "batchNumber": "…", "expiryDate": "2026-12-01",
                    "quantity": 40, "unitsAtRisk": 12.5 }],                 // [] when none
   "dismissed": false }]      // all live medicines are listed; the UI decides what to hide

// POST /replenishment/refresh-forecasts          -> { "refreshed": 6, "failed": 2 }
// POST /replenishment/:medicineId/dismiss         -> 204
// DELETE /replenishment/:medicineId/dismiss       -> 204 (restore)
// POST /replenishment/accept   { "items": [{ "medicineId": "…", "quantity": 40 }], "supplierId": "…" | omitted }
//   -> PO detail (below). Adds to the newest draft for that supplier (or with no supplier), else creates one.
//      A medicine already on that draft gets the quantity added.

// Suppliers. Writes: owner, pharmacist
// GET /suppliers -> [{ "id", "name", "phone": null, "email": null }]   by name
// POST /suppliers { name, phone?, email? } -> 201 supplier    PATCH /suppliers/:id (same fields)
// DELETE /suppliers/:id -> 204, or 409 if a PO uses it

// Purchase orders
// GET /purchase-orders?status=draft|sent|received   newest first
[{ "id": "…", "status": "draft", "supplierId": null, "supplierName": null, "note": null,
   "itemCount": 2, "totalUnits": 80, "createdAt": "…", "sentAt": null, "receivedAt": null }]
// GET /purchase-orders/:id -> the same fields + items:
//   "items": [{ "id", "medicineId", "medicineName", "quantity": 40, "unitCost": null,
//               "receivedQuantity": null, "batchId": null, "batchNumber": null, "expiryDate": null }]
// PATCH /purchase-orders/:id { supplierId?: string | null, note?: string | null }        draft only
// PATCH /purchase-orders/:id/items/:itemId { quantity?, unitCost?: number | null }       draft only
// DELETE /purchase-orders/:id/items/:itemId -> 204                                         draft only
// DELETE /purchase-orders/:id -> 204                                                       draft only
// POST /purchase-orders/:id/send -> detail      owner/pharmacist; draft with ≥ 1 item
// POST /purchase-orders/:id/receive  sent only; every item exactly once; one transaction
//   { "items": [{ "itemId", "batchNumber", "expiryDate": "2027-06-30", "quantity": 40, "unitCost"? }] }
//   -> detail. quantity may differ from ordered. Each line goes through InventoryService.receive.
```

Frontend done 2026-10-29: `/replenishment` (default view = something to order or a flag; "All medicines" / "Show dismissed" filters; "Why?" row with every input and the formula filled in; Accept dialog with editable quantity + supplier; Dismiss / Restore; Refresh forecasts), `/purchase-orders` (Drafts / Sent / Received tabs + Suppliers card) and `/purchase-orders/[id]` (edit order and items, delete, mark as sent for owner/pharmacist, Receive dialog with batch number + expiry per line). Medicine dialog has lead time and safety stock. `lib/api.ts` handles 204. `eslint.config.mjs` now ignores generated `components/ui/**` and `hooks/**` (two shadcn files already failed lint).
Browser-tested on the demo pharmacy with a temporary owner: refresh 8/8; added supplier; accepted N05B adjusted 57 → 60 → on order 60, suggestion 0; dismissed and restored M01AE; edited the item's unit cost, marked sent, received 58 as batch P9-N05B-1 → stock 31 → 89, runout moved Nov 1 → Nov 8; R06 lead time 14 + safety 10 → suggested 51, cleared back to auto → 30. No console errors. Test PO, batch, supplier and user removed afterwards; the 8 refreshed forecasts were kept as demo data.

## Done when
Every suggestion shows its inputs, staff can change it, and only approved suggestions turn into draft purchase orders.
