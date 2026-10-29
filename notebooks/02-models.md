# 02: Model results (phase 7)

Reproduce: `uv run python -m ml_service.train` (≈40 s), then run `02-models.ipynb` for the charts.

## Setup
- **Task:** forecast units sold over the next 7, 14 and 30 days, for each of the 8 categories.
- **One shared model for all categories.** Each series is divided by its own 91-day average, so the same model can later forecast any medicine (phase 8).
- **Features** (only data up to the forecast day): yesterday's sales, mean of the last 7 and 28 days, 28-day variability, share of zero days, the same window one year (52 weeks) earlier, last year's seasonal ratio, and time of year.
- **Split by time:** train on windows ending by 2018-06-30 → tune and choose on 2018-07…12 → refit on everything up to 2018 → score once on **2019-01-01 … 2019-10-08**.
- **Models:** baselines `ma7` (last 7 days' pace × h) and `last_year` (same window 52 weeks earlier); Ridge (alpha 1…10000); Random Forest (300 trees, min_samples_leaf 5/20).
- **Metric:** macro WAPE = average of the 8 categories' WAPE, so every category counts equally.

## Headline: macro WAPE on 2019 (lower is better)

| Horizon | ma7 | last_year | **Ridge (chosen)** | Random Forest | Ridge vs best baseline |
|--------:|----:|----------:|-------------------:|--------------:|-----------------------:|
| 7 days  | 0.297 | 0.352 | **0.265** | 0.265 | 11% lower error |
| 14 days | 0.274 | 0.294 | **0.237** | 0.231 | 14% lower error |
| 30 days | 0.288 | 0.233 | **0.218** | 0.232 | 6% lower error |

- **Ridge beat both baselines on 2019 at every horizon.** The model was chosen on 2018 validation data, not on these test numbers.
- Random Forest is about as good, and slightly better at 14 days, but not better on validation. So the simpler, explainable model is kept, as the roadmap recommends.
- The Ridge settings picked (`alpha = 1000`) are heavily regularized, so the forecast stays close to a weighted blend of the recent pace and last year's same window.

## Per category, 30-day horizon (WAPE on 2019)

| Category | ma7 | last_year | Ridge | RF |
|----------|----:|----------:|------:|---:|
| M01AB | 0.17 | 0.13 | **0.09** | 0.11 |
| N05B | 0.16 | 0.14 | **0.10** | 0.14 |
| N02BA | 0.18 | 0.13 | **0.13** | 0.14 |
| N05C | 0.52 | 0.49 | **0.38** | 0.46 |
| M01AE | 0.29 | **0.19** | 0.21 | 0.20 |
| R03 | 0.48 | **0.35** | 0.36 | 0.40 |
| N02BE | 0.23 | 0.16 | 0.20 | **0.15** |
| R06 | 0.28 | 0.27 | 0.27 | **0.26** |

**Honest weak spot:** for the strongly seasonal, high-volume categories (N02BE, R03, M01AE), "same window last year" or the Random Forest does better than Ridge at 30 days. The shared, heavily regularized model under-uses seasonality for them. Ideas for later: a separate model for high-volume medicines, or a blend of Ridge and last-year.

## What the model relies on (Ridge weights)
- 7-day horizon: recent pace (`mean_7`, `mean_28`) ≈ last year's window (`ly_window`).
- 30-day horizon: last year's window becomes the largest weight (0.124) and the recent pace matters less. Longer windows depend more on seasonality.
- Yesterday's sales (`last_1`) barely matter: single days are too noisy.

## Limits to state in the report
- One pharmacy, 8 drug categories rather than individual products, 2014–2019.
- Out-of-stock days look like zero demand (the dataset has no stock data).
- The model needs **455 days of history** (364 for last year's window + 91 for the scale). Newer medicines must fall back to the `ma7` baseline in phase 8.
