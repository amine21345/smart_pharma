# Phase 14: Automation (V3)

**Goal:** less typing and fewer forgotten tasks: forecasts and checks run by themselves, stock comes in by scanning, and alerts reach people.

## Scheduled jobs
- [x] Nightly per pharmacy: refresh forecasts (reuses `POST /replenishment/refresh-forecasts`), run anomaly detection (phase 12), score live accuracy (phase 11)
- [x] `@nestjs/schedule` cron inside the API is enough at this size. A separate queue (BullMQ + Redis) only once a measured job is too slow for the API process.
- [x] Job runs table: started, finished, ok/failed, counts. Shown to owners. (migration `0017_automation`)

## Notifications
- [x] In-app: unread badge for new critical alerts (out of stock, expired, stockout within lead time, late PO)
- [x] Daily email digest per user (opt-in per pharmacy): critical alerts + suggestions waiting. One mail provider, configured by env. (nodemailer + `SMTP_URL`; Mailpit as the local inbox; migration `0018_email_digest`)

## Barcode scanning
- [x] Medicine packs carry a **GS1 DataMatrix** with GTIN (product), batch number and expiry date. Parse it once (AI 01 / 10 / 17) and fill the Receive and Sell dialogs from one scan.
- [x] Look up the product by `medicines.gtin` (added in phase 16; a plain barcode scan already works at the POS, phase 17)
- [x] Input: USB/Bluetooth scanners type like a keyboard (works in any field). Camera: the browser's native `BarcodeDetector` where available; add a library only if needed on target devices.

## Imports
- [x] Supplier delivery file (CSV) → prefilled Receive dialog for a sent PO, matched on GTIN or name. A person confirms every line.
- [x] Invoice OCR (PDF/photo → lines with name, quantity, price, batch, expiry): a pretrained document model, **always with human verification** before stock changes. Only after the CSV path works. (decisions at the end)

## Done when
Forecasts refresh every night without a click, a scan fills batch and expiry, and critical alerts reach staff outside the app.

## Decisions taken while building: scanning and delivery file (2026-12-15)
- **Frontend only, no backend or schema change.** `frontend/lib/gs1.ts` parses the scan in the browser; receiving reuses `POST /medicines/:id/batches` and `POST /purchase-orders/:id/receive`. Check: `pnpm test` in `frontend/` (`node --test lib/gs1.test.mjs`, Node 24 runs the TypeScript directly; no test framework).
- Parsed: AI 01 (GTIN), 10 (batch), 17 (expiry; `DD = 00` = last day of the month, years read as 20YY), 21 (serial, read but unused). Skipped: 00, 02, 11–16, 20, 22, 30, 37, 240–251, 400, 710–715, 7003, 90–99. An unknown AI stops parsing; what was read before it is kept. Accepted forms: raw with GS (`\x1d`) separators, a symbology prefix (`]d2`, `]C1`, `]Q3`), and the printed `(01)…(17)…(10)…`. A plain EAN-13 is not GS1 and still works as a barcode.
- **GTIN matching zero-pads to 14 digits**, so the DataMatrix GTIN-14 `03400930000120` matches an EAN-13 `3400930000120` stored on the medicine.
- **Keyboard scanners and GS:** many keyboard-wedge scanners send GS as Ctrl+], which browsers don't type; the scan boxes add it back. A scanner that drops GS entirely only works when the batch is the last field: set it to send GS (or Ctrl+]).
- Where a scan goes: **Receive stock** (medicine page) has a "Scan pack" box at the top that fills batch and expiry and refuses a pack of another product. **POS** adds the item by its GTIN; FEFO still picks the batch (the scanned batch is ignored). **Stock count** selects the scanned batch (GTIN + batch, expiry preferred) and focuses its count; Enter in the count goes back to the scan box. A batch not in the count is reported, not added (as decided in phase 18).
- **Camera:** `BarcodeDetector` with the rear camera, polled every 200 ms. The button only shows where the browser has it (Chrome/Edge on Android, macOS, ChromeOS; not Windows/Linux desktop Chrome or Firefox), and the camera needs a secure context (localhost or https). No library added.
- **Delivery file:** a separate "Scan or import delivery" dialog on a sent order, next to the manual Receive (same fields, same action). The CSV is read in the browser, never uploaded. Columns by header name (`gtin`/`barcode`/`ean`/`cip`, `name`/`product`, `batch`/`lot`, `expiry`, `quantity`/`qty`, `unit cost`/`cost`/`price`), `,` or `;`, quoted fields, `DD/MM/YYYY` dates and decimal commas. A line is matched on GTIN, then on the exact medicine name (case and spaces ignored). Lines not on the order and order lines missing from the file are listed; nothing is guessed.
- **Every line has a required "Checked against the packs" box**, so the browser won't submit until a person has ticked each one. The booking is still all lines or none.
- The receive endpoint books one batch per order line, so a second batch of the same medicine in a file is reported and left for the medicine page's Receive.
- Order items carry no GTIN, so the order page loads the medicine list (same 1000-medicine cap as the other pickers) only for a sent order.

## Decisions taken while building: nightly jobs and notifications (2026-12-15)
- **One cron, `0 2 * * *` (02:00 server time), in `backend/src/automation/`.** It loops over every pharmacy and runs three jobs in turn: `refresh_forecasts` (`ReplenishmentService.refreshForecasts`), `detect_anomalies` (`AnomaliesService.detect(pharmacyId, 90)`), `live_accuracy` (`ForecastingService.liveAccuracy`, the Model page's 90-day WAPE). Each job is its own try/catch and writes one `job_runs` row (`ok` with what it returned in `counts`, or `failed` with the error); a pharmacy that blows up entirely is logged and the loop moves on. Sequential, in the API process: no queue.
- **Forecasts count as failed** only when none of the medicines could be refreshed (ml-service down); a partial run is `ok` with `{ refreshed, failed }`.
- **Live accuracy is still computed on read** (phase 11); the nightly job stores that day's per-horizon WAPE in `counts`, so the job list doubles as its history.
- **Run now:** `POST /pharmacies/:id/jobs/run` (owner) runs the same three jobs for that pharmacy only and returns the rows; `GET /pharmacies/:id/jobs` (owner) lists the newest 50. Dashboard "Nightly jobs" card for owners, with a Run now button.
- **The cron never fires in tests:** `NIGHTLY_JOBS=off` disables it (`vitest.config.e2e.ts` sets it, because the e2e tests boot `AppModule`). Same flag for anyone who doesn't want it locally.
- Rows are written when a job ends, so there is no "running" state; a crash mid-job leaves no row.
- **Badge = seen alert keys, not a timestamp.** Alerts are computed, not stored, so they have no "appeared at" (stock can hit zero by a batch expiring, with no movement; a predicted stockout has no event at all). `alert_reads` (pharmacy, user, `seen_at`, `seen_keys`) keeps the keys of the critical alerts a member was shown when they last opened the bell; a current critical alert whose key (`type:medicine[:batch][:order]`) isn't among them is new. Per member, so staff and owner each have their own count. Ceiling: an alert that clears and comes back between two opens counts as already seen.
- **What counts as critical:** GET /alerts' critical ones (out of stock, expired, recalled), late orders (`late_order`, a warning on the dashboard), and `stockout_soon`: the replenishment simulation runs out before the medicine's lead time and nothing is on order (left out when it is already out of stock).
- **UI:** a bell in the header with the count; it opens a dialog with the critical alerts ("New" on the unread ones), and opening it marks the keys it showed as seen (`POST /pharmacies/:id/notifications/seen`, body `{ keys }`), so an alert that appears while the dialog is open still counts. `GET /pharmacies/:id/notifications` → `{ unread, alerts }`, any member.
- The daily email digest came later; see the next section.

## Decisions taken while building: email digest (2026-12-15)
- **One mail library, nodemailer, in `backend/src/mail/` (global `MailService`), configured by `SMTP_URL` + `MAIL_FROM`.** Without `SMTP_URL` it uses nodemailer's `jsonTransport`: the message is built, nothing leaves the process, and the API logs only the subject (an address is personal data). The e2e config sets `SMTP_URL=''`, so tests never need SMTP.
- **Local inbox = Mailpit** (`docker compose up -d mailpit`: SMTP 127.0.0.1:1025, web 127.0.0.1:8025). The Docker api container points at `smtp://mailpit:1025`. No real provider: the project runs locally only.
- **Opt-in = `pharmacy_members.email_digest` (boolean, default false)**, so it is per member per pharmacy and goes when the membership goes. `PUT /pharmacies/:id/email-digest` `{ emailDigest }`, any member, only for themselves; `/auth/me` returns it on each pharmacy. UI: an "Email digest" dialog on the dashboard for every role (pharmacy settings are owner-only).
- **4th nightly job `email_digest`**, after the forecasts so suggestions are fresh. It writes a `job_runs` row like the others, `counts: { optedIn, sent }`. "Run now" (owner) runs it too, so it doubles as "send digest now"; no separate endpoint.
- **Content:** the same critical alerts as the bell (out of stock, expired, recalled, late order, stockout before lead time) plus reorder suggestions waiting (`suggestedQuantity > 0`, not dismissed), with a link to `FRONTEND_URL`. Every role can see both, so the content is per pharmacy; one mail per opted-in member. **No mail on a day with nothing to report.** Pure function `digestMails` (`automation/digest.ts`), unit-tested.
- Not done: a "seen" state for the digest (it repeats an alert every day while it lasts, unlike the badge) and per-member send time.

## Decisions taken while building: invoice OCR (2026-12-15)
- **Flow:** "Read invoice (PDF/photo)" in the same "Scan or import delivery" dialog → Server Action `readInvoice` (`frontend/lib/invoice.ts`) → `POST /pharmacies/:id/purchase-orders/:orderId/invoice-extract` (owner/pharmacist, multipart field `file`, 10 MB, memory only; `backend/src/invoices/`) → ml-service `POST /invoice/extract` (raw file body, `X-API-Key`, 60 s timeout). Nothing is stored, no schema change. The lines fill the **same matching as the CSV** (GTIN, then name with case and spaces ignored), and every line keeps its required "Checked against the packs" box: OCR never books stock.
- **ml-service down → 503** "Invoice reading is unavailable…": the dialog shows it, CSV, scan and manual entry still work.
- **Text-layer PDFs: pypdf** (`extraction_mode="layout"`, which keeps column gaps). A page with under 20 characters of text is treated as a scan and its embedded images are OCR'd. First 10 pages only.
- **Photos and scans: RapidOCR (`rapidocr` 3.10 + `onnxruntime` 1.32)**, PP-OCR detection + recognition models (ONNX) shipped inside the wheel: CPU, no Tesseract or other system binary, installs with `uv add` on Python 3.14 / Windows. Adds ~200 MB to the venv (opencv-headless is most of it). Box rows are grouped after rotating by the boxes' median slope, so a tilted photo still gives rows.
- **Line parsing = plain rules** (`ocr.parse_row`, docstring lists them): GTIN 8/13/14 digits (GS1 check digit; a wrong one is kept at confidence 0.5), expiry `YYYY-MM-DD`, `DD/MM/YYYY`, `DD/MM/YY` or `MM/YYYY` (= end of month), batch after `Lot`/`Batch`/`Lote`/`Charge` (else an upper-case letters+digits token, confidence × 0.6), name = first text chunk, quantity = first whole number, unit cost = first decimal number (`,` or `.`). A line needs a name and a GTIN, or a quantity and a price; total/VAT rows are dropped.
- **Confidence per field** = the OCR score of the weakest box it came from × the rule's factor (1.0 for a text-layer PDF). In the dialog a field below 0.8, or a quantity different from the order, is outlined amber with "check".
- **Measured** (synthetic invoice, 3 lines × 6 fields, 5 Windows fonts × 4 conditions = 20 images, 360 fields): clean 96.7 %, rotated 2° 95.6 %, blur + JPEG q40 85.6 %, half resolution 93.3 %; GTIN, batch and expiry 100 %, unit cost 92 %, quantity 83 %, exact name 82 % (95 % once spaces are ignored, as the matching does). ~2.7 s per image on CPU. The text-layer PDF test reads all fields exactly.
- **Limits:** the sample is synthetic, not real supplier invoices, so real accuracy will be lower. Errors come from glued columns (`104,20` = qty 10 + price 4,20) and stray digits. The **OCR score barely predicts errors** (1 of 22 wrong values was below 0.8): the amber mark is a hint, the per-line tick is the safety. Not handled: multi-line product cells, thousands separators (`1.234,50`), text dates (`AUG 2028`), `MM/YY`, handwritten notes, curved/folded pages.
- Tests: `ml-service/tests/test_ocr.py` (parser rules, hand-built text-layer PDF, a rendered PNG through RapidOCR, API key, 413/422), `backend/test/invoices.e2e-spec.ts` (forwarding with the key, 400/404/413, ml-service unreachable → 503, staff → 403).
