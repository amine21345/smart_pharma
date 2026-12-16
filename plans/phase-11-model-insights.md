# Phase 11: Forecast confidence & model insights (V2)

**Goal:** every forecast says how sure it is and why, and the app shows how good the model is, measured against the baseline.

Builds on phase 7 (Ridge, `artifacts/metadata.json`, `test_predictions.csv`) and phase 9 (safety stock).

## Uncertainty (ml-service)
- [x] Prediction intervals per horizon from the **validation residuals** (empirical 10th / 90th percentile of actual ÷ predicted, per horizon). No new model needed. Check coverage on the 2019 test set: about 80 % of actuals should fall inside p10–p90. Report the measured coverage, whatever it is.
- [x] `POST /forecast` also returns `low` / `high` per horizon. The baseline gets intervals too, from its own residuals.
- [x] Optional comparison: `HistGradientBoostingRegressor` with `loss="quantile"` (the open item from phase 7). Keep it only if its intervals are better calibrated on validation. **Done 2026-12-15, not kept** (`ml_service.compare_hgb`, `ml-service/docs/hgb-comparison.md`). p10–p90 coverage on validation: 79.6 / 81.5 / 80.6 % vs empirical 79.9 / 79.9 / 79.8 %, so it is not better calibrated there (the empirical ratios are fitted on validation). On 2019: 78.1 / 75.5 / 69.9 % vs 79.6 / 75.3 / 67.6 %, with 9–14 % narrower ranges. It is still under the 80 % target at 30 days.

## Explanations
- [x] Ridge is linear, so contribution = coefficient × scaled feature value. Return the top 3 drivers per forecast ("last 28 days' pace", "same period last year", ...) in plain words.
- [x] Medicine page: "Why this forecast?" under the forecast card, plus the p10–p90 band as a shaded area on the chart.

## Model performance page
- [x] ml-service `GET /model`: version, trained-through date, and the validation and test WAPE/MAE per horizon for the model and both baselines (from `metadata.json`)
- [x] Backend passes it through (any member); frontend "Model" page: the results table, "beats baseline by X %", the known weak spots (seasonal high-volume categories at 30 days) and the dataset's limits
- [x] **Live accuracy:** once a forecast's window has passed, compare it with the real sales (`forecasts` + `sale_items`). Show WAPE over the last 90 days of matured forecasts, kept separate from the offline test numbers.

## Replenishment link
- [x] Safety stock option "from uncertainty": `high − point` of the lead-time forecast, in place of `0.5 × 7-day forecast`. Keep the old rule as the default until the coverage check passes.

## Done when
Forecasts show a range and their main drivers, the Model page shows measured accuracy against the baseline, and the interval coverage on the test set is reported honestly.

## Results and decisions (2026-11-09)
- **Measured 2019 coverage of p10–p90** (target 80 %): 7 d **79.5 %**, 14 d **75.4 %**, 30 d **67.7 %**. The 30-day range is too narrow: 2018 H2 (validation) was easier to forecast than 2019. Baseline (`ma7`) ranges: 81.1 / 80.3 / 75.4 %. So "from range" safety stock stays **off by default** (`pharmacies.safety_stock_from_range`, owner setting).
- Ratios are pooled over all 8 categories, one pair per horizon and per method (model, `ma7`), stored in each `model-h{h}.joblib` and in `metadata.json`. Pre-phase-11 forecasts keep `low/high = null`; the UI hides their range.
- Drivers = contribution vs an **average training row** (StandardScaler mean), in units. `season_sin` + `season_cos` are merged into "time of year". A test checks that all contributions add up to forecast − forecast at the average row.
- Weak spots are computed, not hard-coded: categories where the best baseline beat the model on 2019. Same set at every horizon (M01AE, N02BE, R06, plus R03 at 30 d).
- Live accuracy: latest forecast per (medicine, horizon, history end), window ended in the last 90 days, actual = non-voided `sale_items` in the pharmacy-local window (both sources, before returns, like training). WAPE is `null` when nothing was sold in any window (the demo pharmacies today: their sales stop on 2026-10-28).
- Quantile HGB (2026-12-15): tried and not kept, see the item above. It doesn't fix the 30-day calibration (69.9 % on 2019). Still untried: widening the 30-day ratios with a longer validation window.
