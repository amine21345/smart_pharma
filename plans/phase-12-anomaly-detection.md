# Phase 12: Anomaly detection (V2)

**Goal:** flag unusual sales and stock changes as "worth checking". An alert is a prompt to investigate, never proof of an error or of fraud.

## What to detect
| Signal | Source | First method |
|---|---|---|
| Sales spike or drop | daily units per medicine | robust z-score: (day − 28-day median) ÷ MAD; flag above \|z\| > 4 |
| Sales far from forecast | matured forecasts (phase 11) | actual outside the p10–p90 band |
| Unusual stock change | `stock_movements` of type `adjust` / `expire` | large or frequent negative adjustments compared with the pharmacy's own history |
| Inventory record mismatch | movements vs `batches.quantity` | should never happen (one transaction); a check here catches bugs |

- [x] Start with the statistical rules above (in the backend, plain SQL plus arithmetic) (`backend/src/anomalies/`)
- [x] Then **Isolation Forest** in ml-service over per-day features (units, ratio to the 28-day median, weekday, adjustment count). Keep it only if it beats the rules on the evaluation below. (`ml_service.anomaly`; adjustment count is not in the Kaggle data. It beats the rule at the same alert volume: see `ml-service/docs/anomaly-evaluation.md`)

## Evaluation (honest)
- [x] The Kaggle data has no labeled anomalies. Inject synthetic ones (spikes, drops, step changes) into the 2019 test series at known dates and measure precision and recall for the rules vs Isolation Forest. Say clearly that this is synthetic.
- [x] Also list what each method flags on the *real* 2014–2019 data, and check a sample by hand (holidays and stockouts are real causes)

## App
- [x] `anomalies` table: medicine, date, type, score, details, status (`open` / `checked` / `dismissed`), checked_by (migration `0015_anomalies`)
- [x] Detection runs nightly (phase 14 scheduler) and on demand. On demand: `POST /pharmacies/:id/anomalies/detect`, "Run check" on the dashboard. Nightly: the phase 14 cron (02:00) calls `AnomaliesService.detect(pharmacyId, 90)` for every pharmacy (`detect_anomalies` in `job_runs`).
- [x] Dashboard: "Worth checking" list. The medicine page marks anomalous days on the sales chart. Staff mark each one as checked (with a note) or dismissed.

## Done when
Anomalies show up with a reason, staff can resolve them, and precision/recall on injected anomalies is reported for every method tried.

## Decisions taken while building (2026-12-15)
- **Rules in the backend, no ml-service call.** Isolation Forest stays an ml-service evaluation (not served). The spike/drop threshold and the MAD guard come from that evaluation (`ml-service/docs/anomaly-evaluation.md`): about 3–4 alerts per medicine per year, so no extra throttling.
- **Sales spike / drop:** z = (day units − median of the 28 days strictly before) ÷ max(1.4826 × MAD, 1); flagged when |z| > 4. The 1-unit floor is the MAD = 0 guard: skipping those days would miss everything on low-volume medicines (MAD is 0 in most of their windows). Days without sales count as 0 (a filled calendar). A medicine is judged only once it has sold for 28 days, so days before it existed aren't zeros. Voided sales are left out; imported history counts. Today is never judged (not over yet). The rule catches spikes well but rarely drops or step changes; the forecast-band rule covers that gap.
- **Outside forecast:** matured forecasts (window ended before today) with a p10–p90 range, latest per window like the Model page's live accuracy. Date = last day of the window; score = distance outside the band ÷ band width.
- **Stock loss:** units lost per medicine per day (negative `adjust` + `expire`) against all such loss days of the pharmacy in the past year, same robust z, one-sided (> 4). Needs at least 5 past loss days. **Many adjustments** (pharmacy-wide, medicine null): manual negative adjustments per day against the 28 days before; approved-count adjustments and bulk expiry write-offs are left out (one action makes many movements), and only once the pharmacy is 28 days old.
- **Stock mismatch:** batch quantity ≠ sum of its movements, one flag per medicine dated on the latest movement of a mismatched batch, so it doesn't come back every day. Worded as a software problem, never as someone's mistake.
- **Idempotent:** unique on (pharmacy, medicine, date, type), nulls not distinct; re-runs insert with `on conflict do nothing`, so a checked or dismissed flag never reopens and its details are not rewritten.
- **Roles:** any member sees the list; owners and pharmacists run the check and resolve (a flag can be about someone's own adjustments). Checked needs a note; dismissed doesn't. Each resolve writes an `anomaly.resolve` audit entry.
- **UI:** dashboard "Worth checking" card (10 newest open flags, reason, Resolve dialog, Run check). The medicine page's chart is weekly, so a flagged day turns its week's bar amber and the tooltip lists the day and reason (dismissed flags left out).
- Nightly run added in phase 14 (`backend/src/automation/`), no change to this module.
- Not done: the list is capped at 200 newest flags with no paging.
