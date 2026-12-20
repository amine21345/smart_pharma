# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Python 3.14 FastAPI service that forecasts medicine demand for SmartPharma. It is one of three separate repos:
- `../backend`: NestJS, the **only** caller of this service. This service has no database: the backend sends sales history in the request and stores the forecasts it gets back.
- `../frontend`: never calls this service directly.

Phase plans live in `../plans/`; phases 6–8 are about this repo.

## Commands (uv)

```bash
uv sync                                                   # install (incl. dev group: pytest, jupyter, matplotlib)
uv run uvicorn ml_service.main:app --reload --port 8000 --env-file .env   # API (needs ML_API_KEY in .env, see .env.example)
uv run pytest                                             # all tests
uv run pytest tests/test_metrics.py::test_mae_and_wape    # one test
uv run python -m ml_service.train                         # phase 7 experiment + saves artifacts/ (~40 s; needs data/)
uv run jupyter lab                                        # notebooks/ (01 exploration, 02 model results; 02 reads artifacts/)
uv add <pkg> / uv add --dev <pkg>                         # dependencies (never pip install)
```

The package is `src/ml_service/` (uv_build backend), so import it as `ml_service.x`. The Docker image installs without the dev group, so jupyter and matplotlib must not be imported by `ml_service` runtime code.

## Data

`data/` is gitignored. It holds the Kaggle "Pharma Sales Data" CSVs (`salesdaily.csv`, `salesweekly.csv`, `salesmonthly.csv`, `saleshourly.csv`). `data/indonesia/sales.sql` is a second dataset (MariaDB dump, 2015 only, 2,043 products sold): "Retail sales dataset of a pharmacy in Indonesia", Gustriansyah, Mendeley Data, doi:10.17632/2ym7v78wtd.1, CC BY 4.0 (credit it wherever it is used). Not used by any code yet.
- One pharmacy, 2014-01-02 → 2019-10-08, 2106 daily rows, no gaps, no nulls.
- **Wide format:** `datum` + one column per ATC category (`M01AB, M01AE, N02BA, N02BE, N05B, N05C, R03, R06`). These are daily totals per category, not individual sales.
- `datum` is `M/D/YYYY` (hourly: `M/D/YYYY H:MM`, monthly: ISO). Parse with an explicit format.
- Values are fractional (partial packs). Some categories are sparse (N05C has zero sales on 68% of days).
- The daily file's `Hour`/`Year`/`Month`/`Weekday Name` columns are derived helpers (`Hour` is a sum, not an hour). Rebuild calendar features from the date.

## Forecasting rules

- **Split by time, never randomly:** train ≤ 2018-06, validate 2018-07…12, test 2019. Features at date *t* may only use data up to *t − 1* (`shift(1)` before any `rolling`).
- Every model is compared with `baseline.moving_average_forecast` using `metrics.mae` and `metrics.wape` (WAPE, because many days are zero). If a model doesn't beat the baseline, report that; don't hide it.
- Horizons: 7, 14 and 30 days. Target = units over the next h days. **One model shared by all series**: features and target are divided by the series' own 91-day average (`scale`), so the model applies to any medicine. Prediction in units = `model.predict(X) * scale * h` (`train.predict_units`).
- Current result: Ridge (alpha 1000) beats `ma7` and `last_year` on 2019 at all horizons. RF is close but not better on validation. Details are in `notebooks/02-models.md`.
- Forecast ranges (phase 11): p10/p90 of actual ÷ predicted on **validation**, per horizon, separately for the model and `ma7` (`train.interval`, saved in each joblib as `interval`). 2019 coverage is printed by `train` and stored in `metadata.json`; 30 days is under-covered (67.7 %). Drivers are computed at serve time from the Ridge pipeline (`main.drivers`), so they only exist while `kind == "ridge"`.
- A series needs 455 days of history (364 + 91) for all features; shorter histories must fall back to the `ma7` baseline.
- `POST /forecast` (`main.py`) must build features with `features.build_rows` and convert with `train.predict_units`, the same code as training, so serving can't drift from what was evaluated. The API key check fails closed: no `ML_API_KEY` → 503. Contract is in README.md.
- Training is offline (`ml_service.train`) and writes `artifacts/` (`model-h{h}.joblib` + `metadata.json` are committed so the deployed image has them; evaluation CSVs are gitignored). The API only loads saved models at startup and never trains per request.
