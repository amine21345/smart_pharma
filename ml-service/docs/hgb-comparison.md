# HistGradientBoosting: point model and quantile ranges

The optional items from phase 7 (HGB as a point model) and phase 11 (HGB with `loss="quantile"` for the p10–p90 range). Code: `src/ml_service/compare_hgb.py`. Run on 2026-12-15:

```bash
uv run python -m ml_service.compare_hgb   # ~3 min, prints the tables below, writes nothing
```

It does not touch `artifacts/` and does not change the served model.

## Setup

Everything comes from `ml_service.train` by import: `dataset` (features + baselines), `make_model`, `predict_units`, `macro_wape`, `interval`, `GRID`, `TRAIN_END` / `VAL_END`. The only new pieces are the HGB grid and `split()`. `split()` repeats the four lines of `train.run_horizon`'s split with the same constants, because they are inline there and can't be imported. A check that they match: the baseline, Ridge and RF numbers below equal `artifacts/metadata.json` to 3 decimals. `tests/test_compare_hgb.py` checks the boundaries and runs the module on a small synthetic slice.

- **Split:** train = windows ending ≤ 2018-06-30. Validation = origins from 2018-06-30, windows ending ≤ 2018-12-31. Test = origins from 2018-12-31 (2019). Parameters are tuned on validation (fit on train). 2019 is scored once, with models refit on train + validation.
- **Metric:** macro WAPE (mean of the 8 categories' WAPE) and pooled MAE in units, at 7 / 14 / 30 days.
- **HGB point model:** `HistGradientBoostingRegressor(learning_rate=0.05, max_iter=300, early_stopping=False, random_state=0)`, same 9 scaled features and same target (`y` = units ÷ (scale × h)) as Ridge. Light tuning on validation only: `max_leaf_nodes` ∈ {2, 3, 7, 31} × `min_samples_leaf` ∈ {100, 300, 1000}. The first grid was {7, 31} × {20, 100}. Its winner sat on the small-tree edge (7 leaves, 100 per leaf), so the grid was extended once, still scored on validation only. Chosen: 2 leaves / 1000 at 7 and 14 days, 3 leaves / 300 at 30 days. Very small trees win, which means the scaled features leave little non-linearity to learn.
- **Ridge / RF** are re-run with `train.GRID` exactly as in `train.py` (alpha 1000 and `min_samples_leaf` 20 chosen again).
- **Quantile HGB:** the best point-HGB settings per horizon with `loss="quantile"`, one model at `quantile=0.1` and one at 0.9. Each is fit on train and scored on validation, then refit on train + validation and scored on 2019. A crossed pair (low > high) is swapped back into order.
- **Empirical range (what is served):** `train.interval` on Ridge, i.e. point × the p10/p90 of actual ÷ predicted on validation, rounded to 3 decimals as saved in the joblib.
- **Range metrics:** coverage = share of actuals inside [low, high] (target 80 %), and mean width (high − low) in units. Narrower is better only at equal coverage.

## 1. Point model: macro WAPE (lower is better)

Validation (2018 H2), where models are chosen:

| Horizon | `ma7` | `last_year` | Ridge (served) | Random Forest | **HGB** |
|---:|---:|---:|---:|---:|---:|
| 7 days | 0.303 | 0.340 | **0.242** | 0.248 | 0.243 |
| 14 days | 0.264 | 0.267 | 0.187 | 0.202 | **0.180** |
| 30 days | 0.241 | 0.222 | 0.143 | 0.186 | **0.138** |

Test (2019, scored once):

| Horizon | `ma7` | `last_year` | Ridge (served) | Random Forest | **HGB** |
|---:|---:|---:|---:|---:|---:|
| 7 days | 0.297 | 0.352 | **0.265** | 0.265 | 0.268 |
| 14 days | 0.274 | 0.294 | 0.237 | **0.231** | 0.241 |
| 30 days | 0.288 | 0.233 | 0.218 | 0.232 | **0.215** |

Pooled MAE in units:

| Horizon | split | `ma7` | `last_year` | Ridge | RF | HGB |
|---:|---|---:|---:|---:|---:|---:|
| 7 days | validation | 13.26 | 13.88 | **10.51** | 11.11 | 10.84 |
| 7 days | 2019 | 12.22 | 15.07 | 12.09 | **11.62** | 12.48 |
| 14 days | validation | 21.99 | 22.30 | 16.25 | 17.55 | **16.16** |
| 14 days | 2019 | 24.02 | 25.56 | 22.54 | **21.12** | 23.68 |
| 30 days | validation | 45.72 | 41.72 | 28.50 | 33.53 | **27.90** |
| 30 days | 2019 | 55.63 | 41.95 | 44.01 | **42.00** | 43.69 |

**Reading it:**
- HGB beats both baselines at every horizon, on validation and on 2019.
- On validation HGB loses to Ridge at 7 days (0.243 vs 0.242) and beats it at 14 days (0.180 vs 0.187) and 30 days (0.138 vs 0.143).
- On 2019 that doesn't carry over cleanly. HGB is worse than Ridge at 7 days (0.268 vs 0.265) and 14 days (0.241 vs 0.237), and slightly better at 30 days (0.215 vs 0.218).
- All the Ridge–HGB gaps are ≤ 0.007 WAPE. HGB also got more tuning on validation than Ridge (12 settings after one grid extension, against 5 alphas), so its validation score is a little optimistic.

## 2. Ranges: p10–p90 coverage and width

| Horizon | Method | Coverage validation | **Coverage 2019** | Mean width validation (units) | Mean width 2019 (units) |
|---:|---|---:|---:|---:|---:|
| 7 days | empirical (Ridge ratios, served) | 79.9 % | **79.6 %** | 41.2 | 43.1 |
| 7 days | quantile HGB | 79.6 % | **78.1 %** | 36.2 | 37.1 |
| 14 days | empirical (Ridge ratios, served) | 79.9 % | **75.3 %** | 66.8 | 70.6 |
| 14 days | quantile HGB | 81.5 % | **75.5 %** | 60.1 | 62.7 |
| 30 days | empirical (Ridge ratios, served) | 79.8 % | **67.6 %** | 111.1 | 119.7 |
| 30 days | quantile HGB | 80.6 % | **69.9 %** | 94.8 | 108.8 |

The empirical 2019 coverage here (79.6 / 75.3 / 67.6 %) is 0.1 point off the 79.5 / 75.4 / 67.7 % in `metadata.json`. `train.interval` measures coverage with unrounded ratios, and this script uses the 3-decimal ratios that are actually saved and served.

**Reading it:**
- **On validation the empirical method is better calibrated** (within 0.2 point of 80 % at every horizon, against 0.4 / 1.5 / 0.6 points for quantile HGB). That comparison is unfair to HGB: the empirical ratios are *computed on* validation, so ~80 % there is true by construction. The HGB numbers on validation are out-of-sample.
- **On 2019, quantile HGB ranges are 9–14 % narrower** (37.1 vs 43.1, 62.7 vs 70.6, 108.8 vs 119.7 units). Coverage is about equal at 14 days (75.5 vs 75.3 %), 1.5 points lower at 7 days (78.1 vs 79.6 %), and 2.3 points higher at 30 days (69.9 vs 67.6 %).
- **Neither method fixes the 30-day problem.** Both stay near 68–70 % against the 80 % target, because 2019 was harder to forecast than 2018 H2.
- Not measured: how often the served Ridge point would fall outside a quantile-HGB range. The two come from different models, so that can happen.

## Verdict

**Phase 7 (HGB point model): not adopted, Ridge stays.** By the project's rule (best on validation), HGB would win at 14 and 30 days, by 0.007 and 0.005 WAPE. 2019 doesn't confirm it: HGB is worse than Ridge at 14 days and only 0.003 better at 30. Switching would also remove the "Why this forecast?" drivers at those horizons, because they only exist for Ridge. The gain is too small and too unstable to justify that.

**Phase 11 (quantile HGB ranges): not kept, by the plan's criterion.** It is not better calibrated on validation (with the caveat above). On 2019 it gives narrower ranges at about equal coverage, and it is the better option for 30 days if this is revisited. But it still under-covers at 30 days (69.9 %), so "safety stock from range" would stay off either way.

## What switching would take (not done)

Point model to HGB at 14/30 days:
1. `train.py`: add `("hgb", {...})` entries to `GRID` and an `hgb` branch in `make_model` (same constructor as `compare_hgb.make_hgb`). The existing "best on validation" rule would then pick it. The `metadata.json` block needs a third branch, because the `else` path reads `final[-1].coef_` (Ridge pipeline) and HGB has neither `coef_` nor `feature_importances_`. Use permutation importance or omit the block.
2. `main.py`: nothing breaks. `drivers()` already returns `[]` when `kind != "ridge"`, and `GET /model` reads `kind` generically. But the forecast card would lose its drivers at 14/30 days unless per-forecast contributions for trees are added (scikit-learn has none built in; a package such as `shap` would be a new dependency).
3. Retrain (`uv run python -m ml_service.train`). Ranges follow automatically, because `train.interval` works on whichever column is chosen. Then update README / `report/ml.md` numbers. scikit-learn is already a dependency, so the Docker image is unchanged.

Quantile ranges:
1. `train.py`: fit two extra HGB models per horizon (q = 0.1 / 0.9, refit on all data like the point model) and save them in each `model-h{h}.joblib`, e.g. `{"interval_models": {"low": ..., "high": ...}}`.
2. `main.py`: build `low` / `high` with `predict_units(low_model, rows, h)` instead of `point × ratio`, clip them so low ≤ point ≤ high, and keep the ratio method for the `ma7` baseline.
3. Re-measure 2019 coverage and the share of points outside the range before turning on "safety stock from range".
