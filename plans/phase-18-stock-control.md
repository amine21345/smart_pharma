# Phase 18: Stock counts & write-offs (operations)

**Goal:** the numbers in the app match the shelves, and every loss has a recorded reason.

Today a count difference can only be fixed one batch at a time with **Adjust**.

## Physical inventory (stock count)
- [x] Count sessions: full count or a subset (by medicine list, shelf location, or "not counted in 90 days" for cycle counts)
- [x] **Blind count:** the counting screen hides the expected quantity, so people count what they see
- [x] Enter counts per batch (scan the pack, phase 14 DataMatrix fills batch and expiry), on a phone or tablet. Per-batch entry on a stacked, phone-friendly list; a plain barcode filters to that medicine's batches; a DataMatrix scan (keyboard scanner, or the camera where the browser has `BarcodeDetector`) selects that batch and focuses its count.
- [x] Review screen: expected vs counted per batch, difference in units and in value (at unit cost); recount a line
- [x] Approve (owner/pharmacist): writes one `adjust` movement per differing batch, with the session as the reason, in one transaction. Sales during a count are allowed; the snapshot time is stored so they aren't counted as losses.
- [x] Count history: who counted, when, total loss/gain in value

## Write-offs
- [x] "Write off expired" action: moves every expired batch with stock to 0 with `expire` movements (the `expire` movement type exists but nothing uses it yet); per batch or all at once, with a summary of units and value
- [x] Damage/breakage write-off with a required reason category (expired, damaged, recalled, lost, other) instead of free text only
- [x] **Recalls:** mark a batch number as recalled → blocked from sale and FEFO, listed in alerts until returned or written off

## Locations (optional)
- [x] `batches.location` free text (shelf, fridge, back store) for picking and for counting by location. Not a full warehouse system.

## Done when
A full count can be done and approved in one session, expired stock can be written off in one action, and a recalled batch can't be sold.

All three are covered by `backend/test/stock-control.e2e-spec.ts` (real DB).

## Decisions taken while building (2026-11-09)
- **Snapshot per line, not per session.** When a line is counted, `expected` = the batch quantity at that moment. Approval applies `counted − expected` to today's quantity, so sales between counting and approval are not losses. If that would go below 0 (stock sold after it was counted short), the adjustment is clamped; `stock_count_lines.adjusted` stores what was really applied.
- **Blind:** while a count is open, `expected` and differences only come back with `?review=true`, and only for owners/pharmacists. Staff never see them. Closed counts show everything.
- Lines = batches with stock in the scope when the count starts (expired and recalled included: they are on a shelf too). A batch found on the shelf that the system shows at 0 isn't listed: receive or adjust it.
- Approval refuses while any line is uncounted (enter 0 for "not there"). One open count per pharmacy (partial unique index). Cancel keeps the lines for history and changes no stock.
- `stock_movements.category` (`expired | damaged | recalled | lost | count | other`) is the loss reason for phase 19 reports; `note` stays free text. `count` is reserved for approved counts; count movements also link to their count (`stock_count_id`).
- Write-off movement type: `expire` for the `expired` category, `adjust` for the others.
- **Recall** = `batches.recalled_at` (+ `recall_note`) on one batch. `batchIsUsable` now also requires "not recalled", so sales, FEFO, stock totals, replenishment and dashboard skip it (the dashboard's raw SQL repeats the rule). Receiving into a recalled batch number is refused. It's a critical alert while it holds stock; it leaves the "expiring" list. Recalled stock leaves through a write-off (category recalled) or a return to the supplier.
- "Write off expired" skips recalled batches (they go out as recalled), so the preview on the Inventory page and the action always agree.
- Not traced yet: who recalled / lifted a recall and location changes (phase 19 audit trail).
