# Phase 3: Inventory (weeks 2–4)

**Goal:** accurate stock per batch, a full history of every movement, and expiry alerts.

## Backend modules
`medicines/` and `inventory/` (batches, stock movements, FEFO and expiry alerts share one `InventoryService`, so they live in one module instead of separate `batches/` and `stock-movements/` folders). All routes live under `/api/pharmacies/:pharmacyId/`.

### Medicines
- [x] `GET /medicines?search=&lowStock=&page=`: list with total stock (sum of non-expired batches)
- [x] `POST /medicines`, `PATCH /medicines/:id`, `DELETE /medicines/:id` (soft delete if it has history; migration `0002_medicine_soft_delete` adds `medicines.deleted_at`)
- [x] `GET /medicines/:id`: details, its batches, and recent movements

### Batches & movements
- [x] `POST /medicines/:id/batches`: receive stock. Creates the batch and a `receive` movement.
- [x] `POST /batches/:id/adjust` with `{ quantity, reason }`: adjust for breakage or a stock count. Reason is required; owner or pharmacist only.
- [x] `POST /batches/:id/return`: return to supplier
- [x] `GET /stock-movements?medicineId=&type=&from=&to=`: history
- [x] One `InventoryService.move(input, tx?)` that every stock change goes through:
  - locks the batch row (`SELECT ... FOR UPDATE`)
  - refuses to go below 0
  - updates `batches.quantity` and inserts the movement in the same transaction

### FEFO (first expiry, first out)
- [x] `allocate(pharmacyId, medicineId, qty, tx?)` picks non-expired batches ordered by `expiry_date`. Phase 4 sales use it.

### Expiry
- [x] `GET /alerts/expiring?days=60`: batches expiring within N days
- [x] Expired batches don't count as usable stock

## Frontend (done 2026-10-29; create/update/delete in modals, no extra pages)
- [x] `/inventory`: medicines table with search, a low-stock filter, total stock, nearest expiry and status badges, plus an "expired or expiring within 60 days" card
- [x] `/inventory/[id]`: batches table, movement history; **Receive stock**, **Edit**, **Delete** (owner/pharmacist) and per-batch **Adjust** (owner/pharmacist) / **Return** dialogs
- [x] Add medicine: dialog on `/inventory` (opens the new medicine afterwards). No `/inventory/new` page.
- [x] Badges: red when expired stock is on the shelf or out of stock, amber when expiring within 60 days or under the minimum (`lib/stock.ts`)
- [x] Later: show dates in the pharmacy's timezone (done in phase 16) (today both the backend and the frontend use the UTC date for "expires in N days")

## Tests
- [x] Unit: `move()` refuses negative stock; quantity always equals the sum of movements
- [x] Unit: FEFO takes the earliest-expiring batch first and splits across batches
- [x] e2e: receive 10, sell 3, adjust −1 → stock 6 with 3 movements (also: two concurrent sales can't both take the last units)

## Done when
Stock counts match the sum of their movements, batch history is complete, and expiring batches show up.
