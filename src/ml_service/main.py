"""Internal forecasting API. Only the NestJS backend calls it, with the shared X-API-Key."""

import datetime as dt
import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import joblib
import pandas as pd
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, field_validator

from ml_service.features import FEATURES, HORIZONS, build_rows
from ml_service.train import ARTIFACTS, predict_units

BASELINE_DAYS = 7
models: dict[int, dict] = {}  # horizon -> saved artifact {model, version, ...}


@asynccontextmanager
async def lifespan(_: FastAPI):
    folder = Path(os.environ.get("ML_ARTIFACTS_DIR", ARTIFACTS))
    models.clear()
    # joblib = pickle: only load files our own train.py wrote. Never point this at uploaded/remote files.
    for h in HORIZONS:
        if (path := folder / f"model-h{h}.joblib").exists():
            models[h] = joblib.load(path)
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


class Forecast(BaseModel):
    horizon: int
    units: float
    method: Literal["model", "baseline"]


class ForecastResponse(BaseModel):
    model_version: str | None
    history_end: dt.date
    forecasts: list[Forecast]


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "models": {h: m.get("version") for h, m in models.items()}}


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
        # The model needs ~455 days for its last-year features; otherwise use the baseline.
        if artifact and row[FEATURES].notna().all(axis=None):
            units, method, version = predict_units(artifact["model"], row, h).iloc[0], "model", artifact["version"]
        else:
            units, method = s.iloc[-BASELINE_DAYS:].mean() * h, "baseline"
        out.append(Forecast(horizon=h, units=round(float(units), 2), method=method))

    return ForecastResponse(model_version=version, history_end=s.index[-1].date(), forecasts=out)
