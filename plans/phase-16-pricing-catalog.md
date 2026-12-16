# Phase 16: Pricing & catalog (operations)

**Goal:** every medicine has a selling price, a tax rate, a barcode and a pack size, so sales carry money and not just units. Prerequisite for the POS (phase 17).

Today app sales store no price (`sale_items.unit_price` is only filled for imported history) and medicines have no selling price.

## Pharmacy settings
- [x] `pharmacies.currency` (ISO code, e.g. `TND`, `IDR`; the Indonesia demo seed sets `IDR`), `timezone` (closes the "later" item in phase 3: "expires in N days" and "today" use the pharmacy's day, not UTC), receipt header (name, address, tax id, footer text)
- [x] Money is shown with the pharmacy's currency everywhere (stat cards, orders, receipts)

## Medicine catalog
- [x] `medicines.selling_price` numeric(10,2), `tax_rate` (percent, per medicine; pharmacies apply different rates to different products, so it's a setting, not a constant), `gtin` (barcode, unique per pharmacy), `prescription_required` boolean
- [x] **Pack and unit:** `pack_size` (e.g. 30 tablets per box) and `sell_by` (`pack` | `unit`). Stock stays in the smallest unit; the UI converts. Partial packs already work because quantities are numeric(10,2).
- [x] Price history: `price_changes` (medicine, old, new, user, at), so margins and audits stay correct after a change
- [x] Margin shown on the medicine page: selling price vs the latest batch `unit_cost`
- [x] Bulk price update from a CSV (dry run first, like the sales import)

## Sales carry money
- [x] `POST /sales` fills `unit_price` and `tax_rate` from the medicine at the moment of sale (a snapshot, so later price changes don't rewrite history) and stores `sales.total`, `tax_total`
- [x] Sales history and the dashboard show revenue, not only units

## Done when
Every live medicine has a price and tax rate, a sale stores what the customer paid, and a price change never alters past sales.

## Decisions taken while building (2026-10-29)
- Money is `numeric(12,3)` (TND has millimes), not (10,2). `sale_items.unit_price` widened to `numeric(12,4)`: it's the per-unit price (pack price / pack size). Line amount = qty × pack price / pack size, so whole packs are exact.
- Prices include tax (shelf prices). Tax share of a line = amount × rate / (100 + rate). Margin is per unit, tax excluded, against the latest batch with a unit cost.
- A medicine without a selling price can't be sold (400). Migration 0010 backfills prices from the latest priced sale line (the Indonesia demo); the Kaggle seed gets made-up prices (cost × 1.35, 7 % VAT).
- Staff can edit medicines but not change price or tax (403 only when the value actually changes, so the edit form can re-send it).
- Timezone: SQL functions `pharmacy_today`, `medicine_today`, `pharmacy_day_start` (migration 0010) replace `current_date` everywhere; JS uses `PharmaciesService.today()`. The Indonesia seed stays on UTC: its receipt times were stored as UTC clock times.
- Default currency `TND`; the Indonesia seed sets `IDR`. Existing demo pharmacies keep TND until changed in Pharmacy settings (or re-seeded).
