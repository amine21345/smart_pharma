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

## Docker

Normally started by `../backend/docker-compose.yml` (service `ml`), which mounts `artifacts/` read-only at `/app/artifacts` (train first) and publishes port 8000 on 127.0.0.1 only. By hand:

```bash
docker build -t smartpharma-ml .
docker run -p 127.0.0.1:8000:8000 -e ML_API_KEY=... -e ML_ARTIFACTS_DIR=/app/artifacts -v "$PWD/artifacts:/app/artifacts:ro" smartpharma-ml
```

## API

`POST /forecast` with header `X-API-Key: $ML_API_KEY` (unset key → every forecast is refused with 503):

```json
// request: daily totals for ONE medicine, complete days only; missing days count as 0
{ "history": [{ "date": "2019-06-29", "units": 31.5 }, { "date": "2019-06-30", "units": 27 }],
  "horizons": [7, 14, 30] }
// response
{ "model_version": "v20261029", "history_end": "2019-06-30",
  "forecasts": [{ "horizon": 7, "units": 141.57, "low": 91.03, "high": 203.44, "method": "model",
                  "drivers": [{ "label": "last 28 days' pace", "units": 20.5 }, ...] }, ...] }
```

- `method: "model"` needs about 455 days of history (last year's window + a 91-day level). With less, the answer is `"baseline"` (7-day average × horizon).
- `low`/`high`: p10–p90 range = point × the 10th/90th percentile of actual ÷ predicted on validation (separate ratios for model and baseline). `null` if no trained artifact for that horizon. Measured 2019 coverage (target 80 %): 7 d 79.5 %, 14 d 75.4 %, 30 d 67.7 %, so the 30-day range is too narrow.
- `drivers`: top 3 Ridge contributions (coefficient × scaled feature, in units) vs an average training day. Empty for the baseline.
- Fewer than 7 days, duplicate dates, negative units or an unknown horizon → 422.
- `GET /model` (key): version, trained-through date, validation/test macro WAPE and MAE per horizon for the model and both baselines, 2019 WAPE per category, interval coverage. 503 if no `metadata.json`.
- `GET /health` (no key) lists the loaded model version per horizon.

`POST /invoice/extract` (key; phase 14): the body **is** the file (PDF, JPEG or PNG, not multipart, max 10 MB), kept in memory. Text-layer PDFs are read with pypdf; photos and scanned pages with RapidOCR (pretrained PP-OCR ONNX models bundled in the wheel, CPU, ~3 s per image). Answer: `{ "lines": [{ "name", "gtin"?, "batch"?, "expiry"? (YYYY-MM-DD), "quantity"?, "unitCost"?, "confidence": { field: 0–1 }, "raw" }], "warnings": [] }`, candidates for a person to check, never booked as is. 413 over 10 MB, 422 empty or unreadable. Rules and measured accuracy: `ocr.parse_row` and `../plans/phase-14-automation.md`.

## Anomaly detection (phase 12)

`uv run python -m ml_service.anomaly` compares the robust z-score rule (day vs the 28 days before it, \|z\| > 4 with the MAD scaled by 1.4826 and floored at 1 unit) against an Isolation Forest per category, fit on data before 2019. It prints precision/recall on **synthetic** anomalies injected into 2019, then the days each method flags on the real data. Results and verdict are in [docs/anomaly-evaluation.md](docs/anomaly-evaluation.md). The forest wins at the same alert volume (F1 0.31 vs 0.24), but both methods miss almost every drop and step change. Not served by the API yet.

## Layout

- `src/ml_service/main.py`: FastAPI app
- `src/ml_service/data.py`: `load_daily()` turns the Kaggle wide CSV into a `date, category, units` table; `to_series()` returns one category as a daily series
- `src/ml_service/metrics.py`: MAE, WAPE
- `src/ml_service/baseline.py`: moving-average baseline (the benchmark to beat)
- `src/ml_service/features.py`: forecasting features (only past data, scaled per series) + target for 7/14/30-day horizons
- `src/ml_service/anomaly.py`: phase 12 anomaly evaluation (rule vs Isolation Forest), see above
- `src/ml_service/ocr.py`: invoice OCR for `POST /invoice/extract` (pypdf / RapidOCR + line rules), see above
- `src/ml_service/train.py`: `uv run python -m ml_service.train` compares baselines / Ridge / Random Forest on 2019 and saves models + metadata to `artifacts/` (models + metadata.json committed for deploys; CSVs gitignored)
- `src/ml_service/compare_hgb.py`: `uv run python -m ml_service.compare_hgb` (offline, writes nothing) compares HistGradientBoosting as a point model and as quantile p10–p90 ranges with the served Ridge, on train.py's split. Not adopted; results in [docs/hgb-comparison.md](docs/hgb-comparison.md)
- `notebooks/02-models.ipynb`: model comparison charts; results summarised in `02-models.md`
- `notebooks/01-exploration.ipynb`: plots, seasonality and baseline errors; findings summarised in `01-exploration.md`
- `docs/`: [ML fundamentals](docs/ml-fundamentals.md) and [model types](docs/model-types.md), explained with this project's data for non-ML readers
- `data/indonesia/`: second dataset, real sales of one Indonesian pharmacy in 2015 (CC BY 4.0, [Mendeley Data](https://data.mendeley.com/datasets/2ym7v78wtd/1)). Download `sales.zip` there and unzip it to get `sales.sql`.
- `data/`: raw CSVs (gitignored). Download [Pharma Sales Data](https://www.kaggle.com/datasets/milanzdravkovic/pharma-sales-data) into it, or run:
  `uv run --with kagglehub python -c "import kagglehub,shutil,pathlib; [shutil.copy(f,'data') for f in pathlib.Path(kagglehub.dataset_download('milanzdravkovic/pharma-sales-data')).glob('*.csv')]"`
