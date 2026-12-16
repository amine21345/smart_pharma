# Phase 7: Train & evaluate (weeks 7–9)

**Goal:** a forecasting model that beats the baseline on dates it never saw, with honest numbers.

## Status (2026-10-29): done
**Ridge beats both baselines on 2019 at all three horizons** (macro WAPE 0.265 / 0.237 / 0.218 for 7 / 14 / 30 days; 6–14% lower than the best baseline). Full results and weak spots are in `ml-service/notebooks/02-models.md`.

Reproduce everything: `cd ml-service && uv run python -m ml_service.train` (about 40 s), then run `notebooks/02-models.ipynb`.

## The prediction task
- **Target:** units sold over the next **7, 14 and 30 days**, one model per horizon
- **One row** = (category, forecast day *t*), using only sales up to *t*
- **One shared model for all categories**, with each series divided by its own 91-day average. Chosen over one model per category because phase 8 has to forecast *any* medicine, not just the 8 Kaggle categories.

## Split by time, never randomly
Splits are based on the last day each target window covers, so no target crosses a boundary.

| Set | Rule |
|-----|------|
| Train | windows ending ≤ 2018-06-30 |
| Validation (tuning + model choice) | forecast days from 2018-06-30, windows ending ≤ 2018-12-31 |
| Test (scored once) | forecast days from 2018-12-31, so every target is in 2019 |

Final test numbers come from models refit on train + validation. The saved models are then refit on all data.

## Features (`src/ml_service/features.py`)
- [x] Recent pace: yesterday, mean of the last 7 and 28 days, 28-day std, share of zero days in the last 28
- [x] Seasonality: same h-day window 52 weeks earlier, last year's seasonal ratio, time of year (sin/cos of the window midpoint)
- [x] Weekday dropped: 7/14-day windows always contain every weekday, so it adds nothing to window sums
- [x] Leakage test: changing any sales after *t* doesn't change *t*'s features (`tests/test_features.py`)

## Models
1. [x] **Baselines:** `ma7` (last 7 days' pace × h) and `last_year` (same window 52 weeks earlier)
2. [x] **Ridge**, alpha tuned over 1…10000 → 1000 chosen at every horizon
3. [x] **Random Forest**, 300 trees, min_samples_leaf tuned over 5/20. About as good as Ridge but not better on validation, so the simpler Ridge is kept.
4. [x] Optional: `HistGradientBoostingRegressor` (2026-12-15, `uv run python -m ml_service.compare_hgb`, write-up in `ml-service/docs/hgb-comparison.md`). Small trees were tuned on validation. Macro WAPE on validation 0.243 / 0.180 / 0.138 vs Ridge 0.242 / 0.187 / 0.143. On 2019: 0.268 / 0.241 / 0.215 vs Ridge 0.265 / 0.237 / 0.218. It beats both baselines but only edges out Ridge on validation at 14/30 d, and 2019 doesn't confirm it. **Verdict: not adopted, Ridge stays** (it also keeps the drivers). What switching would take is listed in the doc.

## Evaluation
- [x] MAE and WAPE per model × horizon × category → `artifacts/results.csv`; test predictions → `artifacts/test_predictions.csv`
- [x] Summary and per-category tables in `notebooks/02-models.md`
- [x] Actual-vs-forecast charts for 2019 and model weights in `notebooks/02-models.ipynb`
- [x] **Honest weak spot:** for strongly seasonal, high-volume categories (N02BE, R03, M01AE), `last_year` or the Random Forest beats Ridge at 30 days. This is written up as a limitation, with ideas for improving it.

## Saved models
- [x] `artifacts/model-h{7,14,30}.joblib`: `{model, features, horizon, kind, params, version}`
- [x] `artifacts/metadata.json`: version, data trained through, validation/test scores for every model, whether it beats the baseline, model weights
- [x] `artifacts/` is gitignored; rebuild with the command above

## Carried into phase 8
- The model needs **455 days of history** per medicine. For anything shorter, the API falls back to the `ma7` baseline and says so.
- Predictions come out as a ratio: multiply by `scale × h` (the medicine's 91-day average × horizon) to get units. `train.predict_units` shows how.
