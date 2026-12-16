# Phase 8: Integrate ML into the app (weeks 9–10)

**Goal:** a user opens a medicine and sees a forecast from the Python model next to its sales history.

## ml-service API (done 2026-10-29; contract in `ml-service/README.md`, 5 API tests in `tests/test_api.py`)
- [x] `POST /forecast`
  ```json
  // request: history is sent by NestJS; the ML service has no database access
  { "horizons": [7, 14, 30],
    "history": [{ "date": "2026-01-01", "units": 12 }, ...] }
  // response
  { "model_version": "v20261029", "history_end": "2019-06-30",
    "forecasts": [{ "horizon": 7, "units": 84.2, "method": "model" }, ...] }
  ```
- [x] Load the model once at startup, not per request
- [x] History shorter than 455 days (the model needs last year's window + 91 days): answer with the `ma7` baseline and `"method": "baseline"` instead of the model. Return 422 only below 7 days.
- [x] Reuse `features.build_rows` on the posted history and convert with `pred × scale × h`, exactly as `train.predict_units` does, so training and serving can't drift apart.
- [x] `GET /health` also reports the loaded model version
- [x] Only reachable from the backend: no CORS, no public port in production. Check a shared `ML_API_KEY` header (`X-API-Key`); no key configured → 503, so it fails closed.

## Backend ↔ frontend contract (agreed 2026-10-29)
`GET` and `POST /api/pharmacies/:pharmacyId/medicines/:id/forecast`, any member role. GET only reads the latest saved forecast (never calls ml-service); POST regenerates. Both always answer 200 with:
```json
{ "forecast": null | {
    "modelVersion": "v20261029" | null,      // null when every horizon used the baseline
    "generatedAt": "2026-10-29T10:00:00.000Z",
    "historyEnd": "2026-10-28",              // last day sent = yesterday (UTC); forecast covers the days after it
    "horizons": [{ "horizon": 7, "units": 84.2, "method": "model" | "baseline" }] },
  "stale": false,                            // true = POST failed, `forecast` is the previous saved one (or null)
  "error": null | "not_enough_history" | "unavailable" }
```
- `not_enough_history`: no sales in the window, or ml-service answered 422. `unavailable`: timeout, network error, any other non-2xx.
- 404 if the medicine isn't in the pharmacy, as elsewhere.

## Backend (`forecasting/` module)
- [x] New `forecasts` table: id, medicine_id (cascade), horizon_days, predicted_units `numeric(10,2)`, method (`model`|`baseline`), model_version (nullable), history_end_date, generated_at. One generate = one row per horizon, same `generated_at`; "latest" = max `generated_at`. (migration `0005_forecasts`)
- [x] Send only **complete** days (up to yesterday UTC), one total per day, voided sales excluded, last 730 days. Days with no sales may be omitted (they count as 0), **except yesterday: always send it (0 if none)** so `history_end` is yesterday and a run of recent zero days isn't cut off.
- [x] `ForecastingService.regenerate(pharmacyId, medicineId)`: loads daily sales (`SalesService.summary`) → calls ml-service (`fetch` with a 5 s timeout) → saves rows
- [x] `POST /medicines/:id/forecast`: regenerate. `GET /medicines/:id/forecast`: latest saved forecast.
- [x] If ml-service is down or returns an error: keep the last saved forecast and return `{ stale: true, error }`. Never a 500. (e2e against a fake ml-service: 200, 500, 422, 6 s delay, closed port; plus a live check against the real model: 600 days of N02BE → `method: "model"`, `v20261029`)
- [x] `ML_SERVICE_URL` and `ML_API_KEY` in `.env`; `ML_API_KEY` must equal ml-service's, sent as the `X-API-Key` header

## Frontend (done 2026-10-29: `components/forecast/`, `lib/forecast.ts`, `regenerateForecast` in `inventory/actions.ts`)
- [x] Medicine page → "Forecast" card: 7/14/30-day predicted units (shown rounded), "generated X ago", model version, "Regenerate" button
- [x] Chart: past 90 days of sales plus the forecast period (dashed). The model gives totals per horizon, so the line is the average per day of each step (1–7, 8–14, 15–30).
- [x] Clear states: no forecast yet, not enough history, service unavailable (showing the stale forecast), and a note when the 7-day-average baseline was used instead of the model
- Browser-tested on the demo pharmacy with a temporary user: N02BE → model v20261029 (≈228 / 458 / 1,000 units); ml-service stopped → saved forecast stays, error shown; medicine with no sales → "not enough history"; 20 days of imported history → baseline note. Test data deleted afterwards; the N02BE forecast was kept as demo data.

## Docker
- [x] Add an `ml` service to `backend/docker-compose.yml` (build `../ml-service`) for running everything together. Mount `../ml-service/artifacts` at `/app/artifacts` (models are gitignored and not baked into the image) and pass `ML_API_KEY`. (Image built and checked: loads the 3 models, 401 without the key. The `api` service gets `ML_SERVICE_URL=http://ml:8000`. A full `docker compose up --build` of all three hasn't been run yet.)

## Done when
On the demo pharmacy, a medicine page shows a saved forecast from the Python model, and stopping ml-service doesn't break the page.
