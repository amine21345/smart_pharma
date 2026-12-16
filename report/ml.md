# Demand forecasting: data, method and measured results

Every number on this page comes from a run or from a file in the repo. The results table was **re-run from scratch on 2026-12-15** (see [Reproducing](#reproducing-the-results)) and matches the saved artifacts.

## 1. Dataset

**Main dataset:** [Pharma Sales Data (Kaggle)](https://www.kaggle.com/datasets/milanzdravkovic/pharma-sales-data), `salesdaily.csv`.
- One pharmacy, **2014-01-02 → 2019-10-08**: 2,106 days with no missing days, no nulls and no negative values (checked 2026-10-28, `plans/phase-06-python-data.md`).
- Daily **totals per ATC drug category** across 8 categories:

| Code | Category | Avg units/day | Zero-sale days |
|---|---|---:|---:|
| M01AB | Anti-inflammatory, acetic acid derivatives (diclofenac) | 5.0 | 1.9 % |
| M01AE | Anti-inflammatory, propionic acid derivatives (ibuprofen) | 3.9 | 1.7 % |
| N02BA | Analgesics, salicylic acid (aspirin) | 3.9 | 3.7 % |
| N02BE | Analgesics, anilides/pyrazolones (paracetamol) | 29.9 | 1.2 % |
| N05B | Anxiolytics | 8.9 | 2.0 % |
| N05C | Hypnotics and sedatives | 0.6 | 67.9 % |
| R03 | Drugs for obstructive airway diseases | 5.5 | 23.0 % |
| R06 | Antihistamines | 2.9 | 12.2 % |

Computed on 2026-12-15 with `ml_service.data.load_daily()` over all 2,106 days. These agree with `notebooks/01-exploration.md`.

### What the exploration showed (`notebooks/01-exploration.md`)
1. N02BE dominates, at 3× the next category. MAE therefore can't be compared across categories, so WAPE is used.
2. Seasons are strong and differ by category. R06 (antihistamines) peaks Apr–Jun at ×1.6–1.7 its average. N02BE and R03 peak Oct–Jan (cold and flu season) and drop to ×0.55–0.65 in summer.
3. Weekday effects: painkillers and anti-inflammatories sell about 12 % more at weekends, while N05B/N05C drop on Sundays (×0.65 / ×0.56), which suggests prescription-driven demand.
4. Sparse categories (N05C, R03) make single-day forecasts mostly noise, so the project forecasts **7/14/30-day sums**.
5. Levels move ±30 % between years (N02BE: 25.5/day in 2014, 36.4 in 2016, 25.4 in 2017), so recent-pace features matter.

![Weekly sales per category](img/01-weekly-sales.png)
![Average month relative to each category's mean](img/01-seasonality-by-month.png)

### Limitations (stated up front)
- **Categories, not products.** The 8 series are ATC category totals. A real pharmacy forecasts individual products, which are smaller and sparser.
- **No stock data.** A day with zero sales while the item was out of stock looks like zero demand. The model can't tell the two apart.
- **One pharmacy, one location.** Its seasonal patterns may not transfer to other pharmacies.
- No prices, batches or customers. Values are fractional (partial packs), which is why the app stores quantities as `numeric(10,2)`.
- The demo pharmacy's stock, batches and expiry dates are **generated** and labelled "(example data)". Only the sales history is real, shifted so that it ends yesterday.

### Second dataset: one Indonesian pharmacy, 2015
"Retail sales dataset of a pharmacy in Indonesia", Gustriansyah, Mendeley Data, doi:10.17632/2ym7v78wtd.1, CC BY 4.0. `pnpm db:seed:indonesia` builds "Demo Pharmacy Indonesia (example data)" from it: the 374 products sold on at least 100 days, 119,395 receipts at their real times, 350,206 lines with real prices in IDR, and 50 manufacturers as suppliers. Stock and expiry dates are generated (`plans/phase-10-finalize.md`).

**This dataset only covers one year, which is too short for the model.** The model needs 455 days of history: 364 days for last year's window plus 91 days for the scale. So **every forecast in the Indonesia pharmacy uses the `ma7` baseline**, and the app labels it that way. These are real product-level sales, but they can't be used to evaluate the model. This limit is the argument for phase 11: show the uncertainty, and make clear when a baseline was used.

## 2. Prediction task and time split

- **Target:** units sold over the next **7, 14 and 30 days**, with one model per horizon.
- **One row** = (category, forecast day *t*), built only from sales up to *t*.
- **One shared model for all categories.** Each series is divided by its own 91-day average (`scale`), so the same model can forecast any medicine in the app. Units = `prediction × scale × h` (`train.predict_units`, used for both training and serving).

Splits are by time, never random. They use the last day each target window covers, so no target crosses a boundary (`src/ml_service/train.py`):

| Set | Rule | Used for |
|---|---|---|
| Train | windows ending ≤ 2018-06-30 | fitting |
| Validation | forecast days from 2018-06-30, windows ending ≤ 2018-12-31 | choosing hyperparameters and the model |
| Test | forecast days from 2018-12-31, so every target falls in 2019 (up to 2019-10-08) | scored **once**, with models refit on train + validation |

The saved models are then refit on all the data, up to 2019-10-08.

## 3. Features (`src/ml_service/features.py`)

All features use only data up to the forecast day and are divided by `scale`.

| Feature | Meaning (label shown in the app) |
|---|---|
| `last_1` | yesterday's sales |
| `mean_7`, `mean_28` | last 7 / 28 days' pace |
| `std_28` | day-to-day swings over 28 days |
| `zero_28` | share of days without sales in the last 28 |
| `ly_window` | same h-day window 52 weeks earlier ("same period last year") |
| `ly_season` | last year's window ÷ last year's level ("last year's seasonal peak or dip") |
| `season_sin`, `season_cos` | time of year at the window's midpoint |

Weekday was **dropped**: a 7- or 14-day window always contains every weekday, so it adds nothing to window sums. A leakage test (`tests/test_features.py`) checks that changing any sales after *t* never changes *t*'s features.

## 4. Models and metric

- **Baselines:** `ma7` = last 7 days' pace × h. `last_year` = the same window 52 weeks earlier.
- **Ridge** (StandardScaler + Ridge), alpha tuned over 1, 10, 100, 1000, 10000. **1000** was chosen at every horizon.
- **Random Forest**, 300 trees, `min_samples_leaf` tuned over 5 and 20.
- **HistGradientBoosting (HGB)**, offline comparison only (`ml_service.compare_hgb`, write-up in [`ml-service/docs/hgb-comparison.md`](../ml-service/docs/hgb-comparison.md)). Learning rate 0.05, 300 rounds. `max_leaf_nodes` {2, 3, 7, 31} × `min_samples_leaf` {100, 300, 1000} were tuned on validation. Very small trees won: 2 leaves / 1000 at 7 and 14 days, 3 / 300 at 30 days. Same split, features and metrics as the others.
- **Metric: macro WAPE** = the average of the 8 categories' WAPE (Σ|error| ÷ Σ actual), so every category counts equally. WAPE is used because many days are zero. MAE is reported as well.
- The chosen model is the one that is **best on validation**, never on test.

## 5. Results: macro WAPE on 2019, lower is better (reproduced 2026-12-15)

| Horizon | `ma7` | `last_year` | **Ridge (chosen)** | Random Forest | HGB | Ridge vs best baseline |
|---:|---:|---:|---:|---:|---:|---|
| 7 days | 0.297 | 0.352 | **0.265** | 0.265 | 0.268 | 10.8 % lower than `ma7` |
| 14 days | 0.274 | 0.294 | **0.237** | 0.231 | 0.241 | 13.5 % lower than `ma7` |
| 30 days | 0.288 | 0.233 | **0.218** | 0.232 | 0.215 | 6.5 % lower than `last_year` |

Validation (2018 H2), which is where the model was chosen:

| Horizon | `ma7` | `last_year` | Ridge | Random Forest | HGB |
|---:|---:|---:|---:|---:|---:|
| 7 days | 0.303 | 0.340 | **0.242** | 0.248 | 0.243 |
| 14 days | 0.264 | 0.267 | 0.187 | 0.202 | **0.180** |
| 30 days | 0.241 | 0.222 | 0.143 | 0.186 | **0.138** |

**Ridge beats both baselines on 2019 at every horizon.** Random Forest is about as good and slightly better at 14 days, but it was not better on validation, so the simpler and explainable Ridge is kept.

HGB (run 2026-12-15, not in `artifacts/`) also beats both baselines everywhere. On validation it edges out Ridge at 14 and 30 days, by 0.007 and 0.005. On 2019 it is worse than Ridge at 7 and 14 days and only 0.003 better at 30 days. It also got more tuning on validation than Ridge (12 settings, after one grid extension). Switching would lose the "Why this forecast?" drivers, which only exist for Ridge. So **Ridge stays.** What a switch would take is in the HGB doc.

![Macro WAPE on 2019 by horizon](img/02-headline-wape.png)

**Pooled MAE on 2019, in units.** This is not the selection metric, and it is dominated by N02BE:

| Horizon | `ma7` | `last_year` | Ridge | Random Forest | HGB |
|---:|---:|---:|---:|---:|---:|
| 7 days | 12.2 | 15.1 | 12.1 | **11.6** | 12.5 |
| 14 days | 24.0 | 25.6 | 22.5 | **21.1** | 23.7 |
| 30 days | 55.6 | **41.9** | 44.0 | 42.0 | 43.7 |

On MAE, Ridge is not the best at any horizon. At 30 days `last_year` has a lower MAE than Ridge, because the high-volume N02BE category dominates the error in units. Macro WAPE gives each category equal weight, and on that metric Ridge wins.

### Per category, WAPE on 2019 (from `artifacts/results.csv`)

| Category | 7 d `ma7` | 7 d Ridge | 14 d `ma7` | 14 d Ridge | 30 d `last_year` | 30 d Ridge | 30 d RF |
|---|---:|---:|---:|---:|---:|---:|---:|
| M01AB | 0.20 | **0.15** | 0.17 | **0.12** | 0.13 | **0.09** | 0.11 |
| M01AE | **0.23** | 0.24 | **0.23** | 0.23 | **0.19** | 0.21 | 0.20 |
| N02BA | 0.22 | **0.18** | 0.19 | **0.14** | 0.13 | **0.13** | 0.14 |
| N02BE | **0.18** | 0.21 | **0.20** | 0.21 | 0.16 | 0.20 | **0.15** |
| N05B | 0.22 | **0.17** | 0.19 | **0.13** | 0.14 | **0.10** | 0.14 |
| N05C | 0.65 | **0.51** | 0.56 | **0.43** | 0.49 | **0.38** | 0.46 |
| R03 | 0.42 | **0.40** | 0.41 | **0.37** | **0.35** | 0.36 | 0.40 |
| R06 | **0.25** | 0.26 | **0.25** | 0.26 | 0.27 | 0.27 | **0.26** |

**Honest weak spot.** For the strongly seasonal, high-volume categories, the best baseline beats Ridge on 2019. The set is the same at every horizon (M01AE, N02BE, R06), with R03 added at 30 days (`plans/phase-11-model-insights.md`). The shared, heavily regularised model under-uses seasonality for them. Ideas for improving it: a separate model for high-volume medicines, or a blend of Ridge and `last_year`.

![Actual vs 30-day forecast, 2019](img/02-actual-vs-forecast-30d.png)

### What the model relies on
These are the Ridge coefficients on standardised features (`artifacts/metadata.json`). At 7 days, recent pace (`mean_7` 0.082, `mean_28` 0.087) weighs about as much as last year's window (`ly_window` 0.089). At 30 days, `ly_window` has the largest weight (0.124): longer windows depend more on seasonality. Yesterday's sales (`last_1`, 0.012–0.024) barely matter.

![Ridge coefficients per horizon](img/02-ridge-coefficients.png)

## 6. Prediction intervals and coverage (phase 11)

The forecast range is `[point × low, point × high]`, where `low`/`high` are the 10th and 90th percentiles of actual ÷ predicted on **validation**, per horizon. The model and the `ma7` baseline get separate ratios. Coverage is the share of 2019 actual values that fall inside the range. The target is 80 %.

| Horizon | Model low–high ratio | **Model coverage 2019** | Baseline low–high ratio | Baseline coverage 2019 |
|---:|---|---:|---|---:|
| 7 days | 0.643 – 1.437 | **79.5 %** | 0.620 – 1.656 | 81.1 % |
| 14 days | 0.710 – 1.358 | **75.4 %** | 0.659 – 1.600 | 80.3 % |
| 30 days | 0.813 – 1.321 | **67.7 %** | 0.710 – 1.582 | 75.4 % |

The 7-day range is well calibrated. **The 30-day range is too narrow**: the second half of 2018 (validation) was easier to forecast than 2019. For that reason, "safety stock from range" (`pharmacies.safety_stock_from_range`) stays **off by default**.

**Compared with quantile HGB** (`loss="quantile"`, q = 0.1 / 0.9, fit on train for validation and refit on train + validation for 2019; [`hgb-comparison.md`](../ml-service/docs/hgb-comparison.md)). Mean width is in units. The empirical coverage here uses the saved 3-decimal ratios, so it can differ from the table above by 0.1 point.

| Horizon | Empirical coverage val / 2019 | Quantile HGB coverage val / 2019 | Empirical width 2019 | Quantile HGB width 2019 |
|---:|---:|---:|---:|---:|
| 7 days | 79.9 % / 79.6 % | 79.6 % / 78.1 % | 43.1 | 37.1 |
| 14 days | 79.9 % / 75.3 % | 81.5 % / 75.5 % | 70.6 | 62.7 |
| 30 days | 79.8 % / 67.6 % | 80.6 % / 69.9 % | 119.7 | 108.8 |

The empirical ranges are better calibrated on validation. That is partly by construction, because their ratios are computed on validation. By the plan's rule, quantile HGB is therefore **not kept**. On 2019 its ranges are 9–14 % narrower at about the same coverage (+2.3 points at 30 days), but it still misses the 80 % target at 30 days (69.9 %).

Each forecast also returns its top 3 drivers (coefficient × scaled feature, in units, compared with an average training row), shown under "Why this forecast?" on the medicine page.

**Live accuracy** (phase 11) compares matured forecasts with real `sale_items` over the last 90 days. It shows `null` on the demo pharmacies today, because their sales history stops at the seed date, so no forecast window has matured with sales in it. It is kept separate from the offline numbers above.

## 7. What didn't work, or isn't done

- **Ridge trained on one category loses to the baseline.** In a simplified teaching run (7 days, pooled WAPE, `docs/ml-fundamentals.md` §6), Ridge on N02BE alone scored 0.185 against the baseline's 0.179. Pooling all 8 categories through `scale` is what made the model win. These figures come from that doc and were not re-run here.
- **Random Forest** was not better on validation at any horizon, so it was not kept, even though it is better on 2019 at 14 days.
- **An unlimited decision tree overfits.** In the same teaching script it scored WAPE 0.000 on training data and 0.305 on 2019 (`docs/model-types.md`). That doc's model table also comes from the simplified script and was not re-run here.
- **HistGradientBoosting** was tried as a point model. It wins validation at 14/30 days by ≤ 0.007 WAPE, but 2019 doesn't confirm that (worse at 7/14 days). It was not adopted, because it would lose the drivers (§5).
- **The 30-day intervals are under-covered** (67.7 %). Quantile HGB was tried and reached only 69.9 % at 30 days, with narrower ranges, so it was not kept (§6). Still untried: widening the 30-day ratios with a longer validation window.
- **Seasonal high-volume categories** at 30 days: see the weak spot above.
- **Indonesia dataset:** one year is not enough history, so its forecasts are baseline only.
- **A seed bug found on the way.** Shifting the history by whole weeks left up to 6 empty days at the end, which pulled the `ma7` baseline down to about 13 % of real demand. Both seeds now end exactly yesterday (`plans/phase-10-finalize.md`).

## 8. Anomaly detection (phase 12)

Full write-up: [`ml-service/docs/anomaly-evaluation.md`](../ml-service/docs/anomaly-evaluation.md), code in `src/ml_service/anomaly.py`. The table below was **re-run on 2026-12-15** with `uv run python -m ml_service.anomaly` and matches that doc exactly. In the app, the backend runs the |z| > 4 rule (scaled MAD, 1-unit floor) plus forecast-band, stock-loss and stock-mismatch checks; Isolation Forest stays an offline comparison and is not served.

**The methods compared:**
- **Rule:** robust z = (units − median of the previous 28 days) ÷ max(1.4826 × MAD, 1 unit). A day is flagged when |z| exceeds the threshold.
- **Isolation Forest:** 200 trees, one per category, fit on the days before 2019. Its features are units, the ratio to the 28-day median, and weekday.

**The anomalies are synthetic.** The Kaggle data has no labels, so known anomalies were injected into 2019. In each of 8 categories × 5 seeds there is 1 step change (14 days at ×0.3–0.5 or ×2–3), 4 spikes and 4 drops, which makes 880 injected days, scored per day. Real-world precision will be different.

| Method | Precision | Recall | F1 | Flags | Recall spikes | Recall drops | Recall steps |
|---|---:|---:|---:|---:|---:|---:|---:|
| rule \|z\|>3 | 0.388 | 0.222 | 0.282 | 503 | 0.819 | 0.038 | 0.104 |
| **rule \|z\|>4** (backend) | 0.493 | 0.162 | 0.244 | 290 | 0.662 | 0.000 | 0.066 |
| rule \|z\|>5 | 0.645 | 0.111 | 0.190 | 152 | 0.481 | 0.000 | 0.038 |
| iforest 1 % | 0.625 | 0.202 | 0.306 | 285 | 0.731 | 0.000 | 0.109 |
| iforest 2 % | 0.475 | 0.242 | 0.321 | 448 | 0.812 | 0.019 | 0.143 |
| iforest 5 % | 0.363 | 0.336 | 0.349 | 815 | 0.925 | 0.244 | 0.195 |

- **At the same alert volume, Isolation Forest beats the rule.** With about 285 vs 290 flags, it scores F1 0.306 against 0.244, with higher precision and higher recall. The doc reports that this holds in each of the 5 seeds.
- **Both methods find spikes and almost nothing else.** Single-day drops and step changes are mostly missed: a day at 0 for N02BE gives only z ≈ −2.9. Sparse series (N05C, R03) are where both methods fail.
- **On the real 2014–2019 data** (no injections), the rule (|z| > 4) flags 263 days and Isolation Forest (2 %) flags 338, with 142 flagged by both. R03 alone produces 121 of the rule's flags, which look like real bulk or seasonal purchases. On 26 days every category sold 0, which matches Serbian holidays in most cases. The rule catches 2 of those days, the forest 18. In a hand-checked sample of 10 flagged days, 1 was a real closure, 3–4 were real but explainable demand, 3 were one-off spikes worth a look, and 2 were noise.
- **Verdict (from the doc):** Isolation Forest stays as the second method, by the plan's criterion. The backend's explainable rule at |z| > 4 stays the primary "Worth checking" alert.

See also [safety.md](safety.md): a flag is a prompt to check, never proof.

## Reproducing the results

```bash
cd ml-service
uv run python -m ml_service.train      # ~40-60 s; writes artifacts/ (models, results.csv, test_predictions.csv, metadata.json)
uv run jupyter lab                     # notebooks/02-models.ipynb redraws the charts from artifacts/
uv run python -m ml_service.compare_hgb  # ~3 min; HGB point + quantile comparison, prints only (§5, §6)
```

`train.py` has no output-directory option. To leave `artifacts/` untouched, the 2026-12-15 check ran it with the path overridden at runtime:

```bash
uv run python -c "import pathlib, ml_service.train as t; t.ARTIFACTS = pathlib.Path('<scratch dir>'); t.main()"
```

Result: 216/216 rows of `results.csv` and 6,360/6,360 rows of `test_predictions.csv` match the saved artifacts. The largest difference was 2.8e-14 in MAE and 1.1e-16 in WAPE, all in the Random Forest rows, from parallel floating-point summation. Baselines, Ridge, the chosen models, intervals and coverage are identical. Only `version` differs (`v20261215` vs `v20261109`).
