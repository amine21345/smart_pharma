# ml-service

Internal Python service for SmartPharma demand forecasting. Only the NestJS backend calls it.

## Run

```bash
uv sync                                                  # install deps
cp .env.example .env                                     # then set ML_API_KEY (same value as the backend's)
uv run python -m ml_service.train                        # builds artifacts/ (models the API serves)
uv run uvicorn ml_service.main:app --reload --port 8000 --env-file .env  # API -> http://localhost:8000/health
uv run pytest                                            # tests
uv run jupyter lab                                       # notebooks for data exploration
```

## API

`POST /forecast` with header `X-API-Key: $ML_API_KEY` (unset key → every forecast is refused with 503):

```json
// request: daily totals for ONE medicine, complete days only; missing days count as 0
{ "history": [{ "date": "2019-06-29", "units": 31.5 }, { "date": "2019-06-30", "units": 27 }],
  "horizons": [7, 14, 30] }
// response
{ "model_version": "v20261029", "history_end": "2019-06-30",
  "forecasts": [{ "horizon": 7, "units": 141.57, "method": "model" }, ...] }
```

- `method: "model"` needs about 455 days of history (last year's window + a 91-day level). With less, the answer is `"baseline"` (7-day average × horizon).
- Fewer than 7 days, duplicate dates, negative units or an unknown horizon → 422.
- `GET /health` (no key) lists the loaded model version per horizon.

## Layout

- `src/ml_service/main.py`: FastAPI app
- `src/ml_service/data.py`: `load_daily()` turns the Kaggle wide CSV into a `date, category, units` table; `to_series()` returns one category as a daily series
- `src/ml_service/metrics.py`: MAE, WAPE
- `src/ml_service/baseline.py`: moving-average baseline (the benchmark to beat)
- `src/ml_service/features.py`: forecasting features (only past data, scaled per series) + target for 7/14/30-day horizons
- `src/ml_service/train.py`: `uv run python -m ml_service.train` compares baselines / Ridge / Random Forest on 2019 and saves models + metadata to `artifacts/` (gitignored)
- `notebooks/02-models.ipynb`: model comparison charts; results summarised in `02-models.md`
- `notebooks/01-exploration.ipynb`: plots, seasonality and baseline errors; findings summarised in `01-exploration.md`
- `data/indonesia/`: second dataset, real sales of one Indonesian pharmacy in 2015 (CC BY 4.0, [Mendeley Data](https://data.mendeley.com/datasets/2ym7v78wtd/1)). Download `sales.zip` there and unzip it to get `sales.sql`.
- `data/`: raw CSVs (gitignored). Download [Pharma Sales Data](https://www.kaggle.com/datasets/milanzdravkovic/pharma-sales-data) into it, or run:
  `uv run --with kagglehub python -c "import kagglehub,shutil,pathlib; [shutil.copy(f,'data') for f in pathlib.Path(kagglehub.dataset_download('milanzdravkovic/pharma-sales-data')).glob('*.csv')]"`
