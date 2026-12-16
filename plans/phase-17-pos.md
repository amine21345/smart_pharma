# Phase 17: Point of sale (operations)

**Goal:** a fast checkout screen for the counter: scan or search, take payment, print a receipt, and close the till at the end of the day. Stock still moves only through `InventoryService` (FEFO), as every sale does today.

Needs phase 16 (prices, tax, barcodes). Replaces nothing: the "New sale" dialog stays for quick corrections; the POS is the everyday screen.

## Checkout screen (`/pos`, full width, keyboard first)
- [x] Search box always focused: barcode scanners type like a keyboard and end with Enter, so a scan adds the item; typing searches by name or generic name
- [x] Cart: quantity (+/−, by pack or unit), unit price, line total, remove; running subtotal, tax, total
- [x] Stock shown per line; adding more than usable stock is refused with "only N left" (same check as today's sales)
- [x] `prescription_required` items ask for a prescription reference (free text) before checkout. Only the reference is stored, no medical details.
- [x] Discounts: per line or on the total, percent or amount; above a pharmacy-set limit only owner/pharmacist can approve
- [x] Hold and resume a cart (one customer steps aside, serve the next)

## Payment
- [x] Methods: cash, card, other (configurable list); split payment across methods
- [x] Cash: amount given → change due
- [x] `payments` table: sale, method, amount. A sale is complete only when payments = total.
- [x] One transaction: sale + items + payments + stock movements, or nothing (as `POST /sales` already does for stock)

## Receipt
- [x] Sequential receipt number per pharmacy (no gaps: a counter row locked in the sale's transaction)
- [x] Printable receipt page sized for 80 mm thermal printers (browser print, CSS `@page`), with the phase 16 header; reprint from sales history
- [x] Email / download as PDF: "Download PDF" = browser print → Save as PDF; "Email receipt" sends it as HTML

## Returns
- [x] Partial return of a past sale: choose lines and quantities, refund method, reason. Stock goes back with `return` movements to the batches it came from. Today only a whole-sale void exists (owner only).
- [x] Returned items that can't be resold (opened, damaged) go back as `expire`/`adjust` instead, never to sellable stock

## Cash sessions (till)
- [x] Open a session with a starting float; every POS sale belongs to the open session of its user
- [x] Close: count the cash, the app shows expected vs counted and the difference; card totals per method
- [x] End-of-day report (per session and per day): sales, returns, discounts, tax, payments by method. Closed sessions can't be edited.

## Done when
A cashier can scan items, take a split payment, print a numbered receipt, process a partial return, and close the till with a cash count that matches the day's report.

## Decisions taken while building (2026-10-29)
- `/pos` lives in the normal app layout (max width 6xl), not a separate full-screen shell. Search runs in the browser over the medicine list loaded with the page (same 1000-medicine cap as the other pickers).
- Discount approval = the cashier's own role: staff can't exceed `pharmacies.max_staff_discount_percent` (default 10 %), owners/pharmacists can. No "manager PIN" override yet.
- Each sale item stores `gross` and `discount` (its share of the line and sale discounts, split by quantity across FEFO batches). Refunds are paid amount × returned / sold, so discounts are honoured.
- Every app sale gets a receipt number (POS and the quick "New sale" dialog). Only sales with `payments` belong to a till and need it open.
- Prescription reference is per sale (one prescription usually covers several items), required when any item has `prescription_required`, on every app sale.
- Unsellable returns make no stock movement: the units already left stock at the sale. They're kept in `sale_return_items.restock = false` for the loss reports of phase 19.
- A sale can't be voided once it has returns or once its till is closed; use a return instead.
- Held carts live in the browser's localStorage, per pharmacy.
- Payment methods are a per-pharmacy list (`pharmacies.payment_methods`, default cash/card/other); "cash" is the one counted in the till.
- Revenue in sales summaries and the dashboard is after discounts, before returns (phase 19 reports net of returns).

## Decisions taken while building: PDF and emailed receipts (2026-12-15)
- **PDF = the browser.** The receipt page has Print, Download PDF and Email receipt. Download PDF opens the same print dialog (80 mm `@page`) with the document title set to `receipt-<number>`, so "Save as PDF" suggests a useful file name. No server-side PDF library: it would be the heaviest dependency in the API for something the browser already does.
- **Email receipt:** `POST /pharmacies/:id/sales/:saleId/email` `{ to }` (any member, 204). The backend builds the HTML itself (`sales/receipt-html.ts`, same lines as the page, every value escaped) and sends it through the phase 14 `MailService` (Mailpit locally). Imported history has no receipt (400).
- **Data minimization:** the address is used for that send only. The audit entry is `sale.email_receipt` on the sale, with no address (`before`/`after` null). The emailed copy leaves out the prescription reference and the cashier's name, which the printed ticket shows.
