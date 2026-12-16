# Phase 19: Reports & audit trail (operations)

**Goal:** owners can answer "how much did we sell, earn and lose" for any period, export it, and see who changed what.

## Reports (`/reports`, date range + export on each)
- [x] **Sales:** by day/week/month, by medicine, by user, by payment method; units, revenue, tax, discounts, returns
- [x] **Gross margin:** revenue − cost of the batches actually sold (the FEFO movements already link each sale line to its batch, and batches have `unit_cost`). Lines from batches without a cost are counted and reported, not guessed, like the inventory value card.
- [x] **Inventory valuation** at a chosen date (replay movements up to that date), by medicine and in total
- [x] **Losses:** write-offs, count differences and expiries by reason and value (phase 18)
- [x] **Slow movers and dead stock:** no sale in N days, value tied up
- [x] **Purchases:** received orders by supplier, spend, average delivery time (phase 13)
- [x] Export CSV for every report; printable PDF via the browser for the main ones
- [x] Keep them as SQL aggregate queries like the dashboard; add caching only if one is measured as slow

## Audit trail
- [x] `audit_log`: who, when, action, entity, before/after (JSON) for sensitive actions: price changes, discounts above the limit, voids and returns, adjustments and write-offs, count approvals, role changes, deleted medicines, order status changes
- [x] Written in the same transaction as the change, from the services (no DB triggers)
- [x] Owner-only `/audit` view with filters; entries can't be edited or deleted through the API

## Users
- [x] Remove a member and change a role from the UI (owner), with the audit entry
- [x] Per-user activity: sales, returns, discounts given, adjustments

## Done when
The owner can export sales, margin, stock value and losses for any month, and every price change, void, discount and adjustment can be traced to a person.

Covered by `backend/test/reports-audit.e2e-spec.ts`: a controlled scenario whose numbers are checked by hand (sales, payments, margin, stock value now and the day before, losses, slow movers, per-person activity) plus the audit entries and member rules.

## Decisions taken while building (2026-11-09)
- **Access:** reports for owners and pharmacists; the People report, `/team` and `/audit` for owners only. Periods are pharmacy-local days, inclusive, at most 3 years.
- **Sales:** revenue = what was paid (after discounts, tax included); tax is taken out of each line at its own rate. Returns count on the day they were made (refund amount), not on the original sale's day. Voided sales are left out. By payment method: payment rows, plus "not recorded" for sales without payments (quick sales, imported history), refunds by refund method.
- **Margin** is ex tax and net of returns: a return takes its revenue back, and its cost too when the units went back on the shelf (an unsellable return keeps its cost: those units are lost). Lines without a batch cost (or without a batch: imported history) are reported as "revenue without cost" and excluded from margin %.
- **Stock value at a date** = today's batch quantity minus every movement after that day, rather than a replay from zero, so batches loaded without a receive movement (demo seed) are still right. "Unusable" = expired before that day or recalled by then.
- **Losses:** `adjust`/`expire` movements grouped by `category` (old free-text adjustments show as "Adjustment (no reason)"), plus unsellable customer returns. Losses and gains (units found in a count) are separate columns, both at batch unit cost.
- **Audit entries** come from `AuditService.record(entry, tx)`, always inside the change's own transaction. Actions: `medicine.price` (also the first price and CSV imports), `medicine.delete`, `sale.discount` (only above `max_staff_discount_percent`: every discount is already on its sale with the cashier), `sale.void`, `sale.return`, `stock.adjust`, `stock.write_off`, `stock.write_off_expired`, `stock.recall`, `stock.recall_lifted`, `count.approve`, `count.cancel`, `member.add|role|remove`, `pharmacy.settings` (changed fields only), `order.send|receive|delete`. Location changes and price-only previews aren't audited.
- **Members:** a pharmacy always keeps one owner (member rows locked while checking). Removing someone removes access only; their sales and movements keep their name.
- CSV: one spec per report (`frontend/lib/report-specs.ts`) drives both the table and the export. Raw numbers, a totals line, and text cells starting with `= + - @` are prefixed with `'` so a spreadsheet never runs them as formulas. Print: the app header is hidden in print, so the browser's "Save as PDF" gives a clean report.
- Not done: no caching (nothing measured slow yet); purchases depend on order unit costs, and supplier lead-time analysis stays in phase 13.
