"""Internal forecasting API. Only the NestJS backend calls it, with the shared X-API-Key."""

import datetime as dt
import json
import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import joblib
import pandas as pd
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, field_validator

from ml_service import ocr
from ml_service.features import FEATURES, HORIZONS, build_rows
from ml_service.train import ARTIFACTS, predict_units

BASELINE_DAYS = 7
TOP_DRIVERS = 3
models: dict[int, dict] = {}  # horizon -> saved artifact {model, version, interval, ...}
metadata: dict = {}  # artifacts/metadata.json: offline evaluation results

# Plain words for each feature; the two calendar features read as one driver.
DRIVER_LABELS = {
    "last_1": "yesterday's sales",
    "mean_7": "last 7 days' pace",
    "mean_28": "last 28 days' pace",
    "std_28": "day-to-day swings",
    "zero_28": "days without sales lately",
    "ly_window": "same period last year",
    "ly_season": "last year's seasonal peak or dip",
    "season_sin": "time of year",
    "season_cos": "time of year",
}


@asynccontextmanager
async def lifespan(_: FastAPI):
    folder = Path(os.environ.get("ML_ARTIFACTS_DIR", ARTIFACTS))
    models.clear()
    metadata.clear()
    # joblib = pickle: only load files our own train.py wrote. Never point this at uploaded/remote files.
    for h in HORIZONS:
        if (path := folder / f"model-h{h}.joblib").exists():
            models[h] = joblib.load(path)
    if (path := folder / "metadata.json").exists():
        metadata.update(json.loads(path.read_text()))
    yield


app = FastAPI(title="SmartPharma ML service", lifespan=lifespan)


def require_api_key(x_api_key: str | None = Header(default=None)) -> None:
    expected = os.environ.get("ML_API_KEY")
    if not expected:  # fail closed: a missing config must not open the API
        raise HTTPException(503, "ML_API_KEY is not configured")
    if not x_api_key or not secrets.compare_digest(x_api_key, expected):
        raise HTTPException(401, "Invalid API key")


class DailySales(BaseModel):
    date: dt.date
    units: float = Field(ge=0)


class ForecastRequest(BaseModel):
    history: list[DailySales] = Field(min_length=1, max_length=10_000)  # complete days only
    horizons: list[Literal[7, 14, 30]] = Field(default=list(HORIZONS), min_length=1)

    @field_validator("history")
    @classmethod
    def unique_dates(cls, v: list[DailySales]) -> list[DailySales]:
        if len({p.date for p in v}) != len(v):
            raise ValueError("duplicate dates in history")
        return v


class Driver(BaseModel):
    label: str
    units: float  # how much this pushes the forecast up (+) or down (−) vs an average day in training


class Forecast(BaseModel):
    horizon: int
    units: float
    low: float | None = None  # p10–p90 range; None when no trained artifact exists for this horizon
    high: float | None = None
    method: Literal["model", "baseline"]
    drivers: list[Driver] = []


class ForecastResponse(BaseModel):
    model_version: str | None
    history_end: dt.date
    forecasts: list[Forecast]


def drivers(artifact: dict, row: pd.DataFrame, h: int) -> list[Driver]:
    """Ridge is linear: contribution = coefficient × scaled feature, converted to units like the forecast."""
    if artifact.get("kind") != "ridge":
        return []
    scaler, ridge = artifact["model"][0], artifact["model"][-1]
    x = row[FEATURES].to_numpy(dtype=float)[0]
    contrib = (x - scaler.mean_) / scaler.scale_ * ridge.coef_ * row["scale"].iloc[0] * h
    by_label: dict[str, float] = {}
    for f, c in zip(FEATURES, contrib):
        by_label[DRIVER_LABELS[f]] = by_label.get(DRIVER_LABELS[f], 0.0) + float(c)
    top = sorted(by_label.items(), key=lambda kv: -abs(kv[1]))[:TOP_DRIVERS]
    return [Driver(label=label, units=round(units, 2)) for label, units in top]


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "models": {h: m.get("version") for h, m in models.items()}}


@app.get("/model", dependencies=[Depends(require_api_key)])
def model_info() -> dict:
    """Offline evaluation from training: the chosen model vs both baselines, per horizon."""
    if not metadata:
        raise HTTPException(503, "No trained model: run `python -m ml_service.train`")
    horizons = []
    for h, m in metadata["horizons"].items():
        cols = [m["kind"], "ma7", "last_year"]
        horizons.append({
            "horizon": int(h),
            "model": m["kind"],
            "best_baseline": m["best_baseline"],
            "trained_through": m["trained_through"],
            "validation": {c: {"wape": m["val_macro_wape"][c], "mae": m.get("val_mae", {}).get(c)} for c in cols},
            "test": {c: {"wape": m["test_macro_wape"][c], "mae": m.get("test_mae", {}).get(c)} for c in cols},
            "test_wape_by_category": m.get("test_wape_by_category", {}),
            "interval": m.get("interval"),
        })
    return {"version": metadata["version"], "horizons": horizons}


@app.post("/forecast", dependencies=[Depends(require_api_key)])
def forecast(req: ForecastRequest) -> ForecastResponse:
    s = pd.Series({pd.Timestamp(p.date): p.units for p in req.history}).sort_index()
    s = s.asfreq("D", fill_value=0)  # days with no record = no sales
    if len(s) < BASELINE_DAYS:
        raise HTTPException(422, f"Need at least {BASELINE_DAYS} days of history")

    out, version = [], None
    for h in sorted(set(req.horizons)):
        row = build_rows(s, h).iloc[[-1]]  # forecast from the last known day
        artifact = models.get(h)
        why: list[Driver] = []
        # The model needs ~455 days for its last-year features; otherwise use the baseline.
        if artifact and row[FEATURES].notna().all(axis=None):
            units, method, version = predict_units(artifact["model"], row, h).iloc[0], "model", artifact["version"]
            why = drivers(artifact, row, h)
        else:
            units, method = s.iloc[-BASELINE_DAYS:].mean() * h, "baseline"
        # Range = point × validation ratio quantiles (train.interval); the baseline has its own.
        band = (artifact or {}).get("interval", {}).get(method)
        low, high = (round(float(units * band[k]), 2) for k in ("low", "high")) if band else (None, None)
        out.append(Forecast(horizon=h, units=round(float(units), 2), low=low, high=high, method=method, drivers=why))

    return ForecastResponse(model_version=version, history_end=s.index[-1].date(), forecasts=out)


@app.post("/invoice/extract", dependencies=[Depends(require_api_key)])
async def invoice_extract(request: Request) -> dict:
    """Body = the file itself (PDF, JPEG or PNG, not multipart), kept in memory and never written to disk.

    Returns candidate lines {name, gtin?, batch?, expiry?, quantity?, unitCost?, confidence, raw} for a
    person to check; see ocr.py. 413 over 10 MB, 422 for an empty or unreadable file.
    """
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > ocr.MAX_BYTES:
            raise HTTPException(413, "The file is over 10 MB")
    if not data:
        raise HTTPException(422, "Empty file")
    try:
        return await run_in_threadpool(ocr.extract, bytes(data))  # OCR takes seconds: off the event loop
    except ocr.UnreadableFile as e:
        raise HTTPException(422, str(e)) from e
