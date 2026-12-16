# Phase 10: Test, present (weeks 12–14)

**Goal:** a reliable demo plus an honest ML report.

## Testing checklist
- [x] Auth: login, expired token, wrong pharmacy (403), role restrictions — `backend/test/auth.e2e-spec.ts` (+ role checks in inventory/sales/replenishment specs)
- [x] Stock: receive / sell / adjust / return keep quantity equal to the sum of movements; no negative stock; FEFO order — `inventory.e2e-spec.ts` "every flow keeps each batch equal to the sum of its movements", `sales.e2e-spec.ts` "sells FEFO across batches"
- [x] Two sales at the same time on the last unit: exactly one succeeds — `finalize.e2e-spec.ts` (5 concurrent HTTP sales of 1 unit → one 201, stock 0), plus the service-level row-lock test in `inventory.e2e-spec.ts`
- [x] CSV import: bad dates, negative quantities, unknown medicines, empty file, duplicate rows — `src/sales/sales-import.spec.ts` (unit) and `finalize.e2e-spec.ts` (over HTTP, incl. no file and two concurrent imports of the same day)
- [x] ML: ml-service down, too little history, bad payload → the app still works — `forecasting.e2e-spec.ts` (500, garbage body, 422, timeout, closed port) and `finalize.e2e-spec.ts` (ml down: refresh-forecasts, model page, replenishment, sales, dashboard still answer); `ml-service` pytest passes
- [x] ML evaluation re-run from scratch reproduces the results table (2026-12-15: `train.main()` with `ARTIFACTS` pointed at a scratch dir, ~56 s. All 216 `results.csv` rows and 6,360 test predictions match `artifacts/`. Baselines, Ridge, intervals and coverage are identical; RF differs only by float noise, ≤ 3e-14. See `report/ml.md`)
- [x] Frontend smoke test of the main flows (login → receive stock → sell → dashboard → forecast → replenishment). Done 2026-12-15 with Playwright as pharmacist and staff: every flow OK, 0 console errors. Fixed after: tall dialogs now scroll, all dates/times use the pharmacy timezone (demo pharmacy = Africa/Tunis).

## Demo data
Runs locally only. Start order (db → migrate → ml-service → api → frontend), seed commands and accounts: "Run locally" and "Demo data" in `backend/README.md`. `docker compose up -d --build` in `backend/` starts db + ml + api, and the api container applies migrations before starting (`src/db/migrate.ts`).
- [x] Seed script: "Demo Pharmacy" with the 8 Kaggle categories as medicines, their imported sales history, and generated batches/expiry dates. **Label it as example data in the UI.** `pnpm db:seed` (2026-12-15: 8 medicines, 8 batches, 2,106 imported days / 14,455 lines ending yesterday). Pharmacy name ends in "(example data)" and the header shows an amber "Example data" badge for it.
- [x] Demo accounts: owner (`SEED_OWNER_EMAIL`), `pharmacist@demo.local`, `staff@demo.local` (`SEED_PASSWORD`). Commands in `backend/README.md` "Demo data".
- [x] Second demo pharmacy (2026-10-29): `pnpm db:seed:indonesia` → "Demo Pharmacy Indonesia (example data)" for the same `SEED_OWNER_EMAIL`. Real 2015 sales of one Indonesian pharmacy (Gustriansyah, Mendeley Data, doi:10.17632/2ym7v78wtd.1, CC BY 4.0; file in `ml-service/data/indonesia/`): the 374 products sold on ≥ 100 days, 119,395 receipts at their real times, 350,206 lines with real prices, purchase cost as batch unit cost, 50 manufacturers as suppliers. Stock and expiry are generated (sized on the last 28 days of demand). Prices in IDR. History is shifted to end yesterday. One year is too short for the model, so every forecast there is the `ma7` baseline: say so in the report, and use it as the argument for phase 11. Takes about 2.5 min including 374 forecasts (ml-service must be running).
- [x] Seed fixes found on the way: history now ends exactly yesterday in both seeds (whole-week shifts left up to 6 empty days, which pulled the baseline down to ~13 % of real demand); migration `0009_fk_indexes` adds `sale_items(sale_id)`, `sale_items(batch_id)`, `stock_movements(sale_id)` (deleting a pharmacy with 119k sales took > 10 min without them, seconds with them)

## Report and presentation
Written 2026-12-15 in `report/` (Markdown, Mermaid diagrams that render on GitHub; index in `report/README.md`).
- [x] Architecture diagram (the 3 repos + Postgres): `report/architecture.md`
- [x] Database diagram (Mermaid erDiagram generated from `schema.ts`, all 21 tables including `anomalies`, instead of Drizzle Studio/dbdiagram): `report/database.md`
- [x] ML section: dataset, its limitations (categories not products, no stock data, one pharmacy), time split, features, baseline vs models table, charts, what didn't work: `report/ml.md` (charts exported to `report/img/`). Its anomaly-detection section summarizes `ml-service/docs/anomaly-evaluation.md`; that table was re-run and matches
- [x] Safety note: suggestions are reviewed by staff; forecasts aren't medical decisions; anomalies are prompts, not proof: `report/safety.md`
- [x] Live demo script: `report/demo-script.md` (~10 min, account per step, backup-video checklist)
- [ ] Recorded backup video (the script and checklist are ready; still to record)

## Done when
The app runs the full flow locally on demo data, and the report shows measured ML results against the baseline.
