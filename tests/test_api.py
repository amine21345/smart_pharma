import json

import joblib
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from ml_service.features import FEATURES, build_rows
from ml_service.train import make_model, predict_units

KEY = {"X-API-Key": "test-key"}


def history(days: int, seed=0) -> list[dict]:
    rng = np.random.default_rng(seed)
    dates = pd.date_range("2017-01-01", periods=days, freq="D")
    return [{"date": d.date().isoformat(), "units": float(u)} for d, u in zip(dates, rng.poisson(5, days))]


@pytest.fixture
def client(tmp_path, monkeypatch):
    # A tiny real model for h=7 only, so h=14/30 exercise the baseline fallback.
    s = pd.Series([p["units"] for p in history(900)], index=pd.date_range("2017-01-01", periods=900))
    rows = build_rows(s, 7).dropna()
    model = make_model("ridge", {"alpha": 1}).fit(rows[FEATURES], rows["y"])
    interval = {"model": {"low": 0.5, "high": 2.0}, "baseline": {"low": 0.8, "high": 1.25}}
    joblib.dump({"model": model, "features": FEATURES, "horizon": 7, "kind": "ridge", "version": "vtest",
                 "interval": interval}, tmp_path / "model-h7.joblib")
    meta = {"version": "vtest", "horizons": {"7": {
        "kind": "ridge", "trained_through": "2019-10-08", "best_baseline": "ma7",
        "val_macro_wape": {"ridge": 0.2, "ma7": 0.3, "last_year": 0.4},
        "test_macro_wape": {"ridge": 0.25, "ma7": 0.3, "last_year": 0.35}}}}
    (tmp_path / "metadata.json").write_text(json.dumps(meta))

    monkeypatch.setenv("ML_ARTIFACTS_DIR", str(tmp_path))
    monkeypatch.setenv("ML_API_KEY", "test-key")
    from ml_service.main import app

    with TestClient(app) as c:  # `with` runs the startup that loads models
        yield c


def test_requires_api_key(client, monkeypatch):
    body = {"history": history(30)}
    assert client.post("/forecast", json=body).status_code == 401
    assert client.post("/forecast", json=body, headers={"X-API-Key": "wrong"}).status_code == 401
    monkeypatch.delenv("ML_API_KEY")
    assert client.post("/forecast", json=body, headers=KEY).status_code == 503  # fail closed


def test_long_history_uses_model_where_one_exists(client):
    res = client.post("/forecast", json={"history": history(600)}, headers=KEY)
    assert res.status_code == 200
    body = res.json()
    by_h = {f["horizon"]: f for f in body["forecasts"]}
    assert by_h[7]["method"] == "model" and body["model_version"] == "vtest"
    assert by_h[14]["method"] == "baseline"  # no h=14 model in this test
    assert all(f["units"] >= 0 for f in body["forecasts"])
    assert body["history_end"] == "2018-08-23"


def test_short_history_falls_back_to_7_day_average(client):
    h = history(100)
    res = client.post("/forecast", json={"history": h, "horizons": [7]}, headers=KEY)
    f = res.json()["forecasts"][0]
    assert f["method"] == "baseline"
    assert f["units"] == pytest.approx(np.mean([p["units"] for p in h[-7:]]) * 7, abs=0.01)


def test_missing_days_count_as_zero(client):
    h = [{"date": "2018-01-01", "units": 70}, {"date": "2018-01-07", "units": 0}]  # 5 silent days between
    f = client.post("/forecast", json={"history": h, "horizons": [7]}, headers=KEY).json()["forecasts"][0]
    assert f["units"] == pytest.approx(70.0)  # 70 units over the last 7 days -> 70 next week


def test_rejects_bad_input(client):
    assert client.post("/forecast", json={"history": history(5)}, headers=KEY).status_code == 422  # < 7 days
    dup = history(10) + history(1)
    assert client.post("/forecast", json={"history": dup}, headers=KEY).status_code == 422
    neg = history(10)
    neg[0]["units"] = -1
    assert client.post("/forecast", json={"history": neg}, headers=KEY).status_code == 422
    assert client.post("/forecast", json={"history": history(10), "horizons": [5]}, headers=KEY).status_code == 422


def test_model_forecast_has_range_and_drivers(client):
    body = client.post("/forecast", json={"history": history(600)}, headers=KEY).json()
    by_h = {f["horizon"]: f for f in body["forecasts"]}
    f7 = by_h[7]
    assert f7["low"] == pytest.approx(f7["units"] * 0.5, abs=0.01)
    assert f7["high"] == pytest.approx(f7["units"] * 2.0, abs=0.01)
    assert 1 <= len(f7["drivers"]) <= 3
    assert len({d["label"] for d in f7["drivers"]}) == len(f7["drivers"])  # sin+cos merged into one label
    assert by_h[14]["low"] is None and by_h[14]["drivers"] == []  # no artifact -> no range, no drivers


def test_baseline_uses_its_own_range(client):
    f = client.post("/forecast", json={"history": history(100), "horizons": [7]}, headers=KEY).json()["forecasts"][0]
    assert f["method"] == "baseline" and f["drivers"] == []
    assert f["low"] == pytest.approx(f["units"] * 0.8, abs=0.01)


def test_drivers_add_up_to_the_forecast(monkeypatch):
    # All contributions together = forecast minus the forecast for an average training row.
    import ml_service.main as m

    s = pd.Series([p["units"] for p in history(900)], index=pd.date_range("2017-01-01", periods=900))
    rows = build_rows(s, 7).dropna()
    model = make_model("ridge", {"alpha": 1}).fit(rows[FEATURES], rows["y"])
    row, avg = rows.iloc[[-1]], rows.iloc[[-1]].copy()
    avg[FEATURES] = model[0].mean_
    artifact = {"kind": "ridge", "model": model}

    assert len(m.drivers(artifact, row, 7)) == 3
    monkeypatch.setattr(m, "TOP_DRIVERS", 99)
    total = sum(d.units for d in m.drivers(artifact, row, 7))
    expected = (predict_units(model, row, 7) - predict_units(model, avg, 7)).iloc[0]
    assert total == pytest.approx(expected, abs=0.05)


def test_model_info(client):
    assert client.get("/model").status_code == 401
    body = client.get("/model", headers=KEY).json()
    assert body["version"] == "vtest"
    h7 = body["horizons"][0]
    assert h7["horizon"] == 7 and h7["test"]["ridge"]["wape"] == 0.25 and h7["test"]["ma7"]["mae"] is None
