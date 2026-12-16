"""Phase 7: compare baselines, Ridge and Random Forest on unseen dates, then save the final models.

    uv run python -m ml_service.train

Time split (by the last day each target window covers, so no target leaks across a boundary):
    train       windows ending <= 2018-06-30
    validation  origins from 2018-06-30, windows ending <= 2018-12-31  -> pick hyperparameters + model
    test        origins from 2018-12-31 (2019 only), scored once with models refit on train+validation
Then the chosen model is refit on all data and saved to artifacts/.
"""

import json
from datetime import date

import joblib
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ml_service.data import CATEGORIES, DATA_DIR, load_daily, to_series
from ml_service.features import FEATURES, HORIZONS, build_rows
from ml_service.metrics import mae, wape

ARTIFACTS = DATA_DIR.parent / "artifacts"
TRAIN_END = pd.Timestamp("2018-06-30")
VAL_END = pd.Timestamp("2018-12-31")
BASELINES = ["ma7", "last_year"]
SERVING_BASELINE = "ma7"  # what main.py falls back to on short histories
Q_LOW, Q_HIGH = 0.1, 0.9
GRID = [("ridge", {"alpha": a}) for a in (1, 10, 100, 1000, 10000)] + [
    ("rf", {"min_samples_leaf": n}) for n in (5, 20)
]


def make_model(kind: str, params: dict):
    if kind == "ridge":
        return make_pipeline(StandardScaler(), Ridge(**params))
    return RandomForestRegressor(n_estimators=300, n_jobs=-1, random_state=0, **params)


def dataset(df: pd.DataFrame, h: int) -> pd.DataFrame:
    """All categories stacked, one row per (category, origin), with baseline forecasts in units."""
    parts = []
    for c in CATEGORIES:
        rows = build_rows(to_series(df, c), h).dropna(subset=FEATURES + ["y"])
        rows = rows.rename_axis("origin").reset_index()
        rows["category"] = c
        rows["target_end"] = rows["origin"] + pd.Timedelta(days=h)
        rows["ma7"] = rows["mean_7"] * rows["scale"] * h  # last 7 days' pace, extended over h days
        rows["last_year"] = rows["ly_window"] * rows["scale"] * h  # same window 52 weeks earlier
        parts.append(rows)
    return pd.concat(parts, ignore_index=True)


def predict_units(model, frame: pd.DataFrame, h: int) -> pd.Series:
    pred = model.predict(frame[FEATURES]) * frame["scale"] * h
    return pd.Series(pred, index=frame.index).clip(lower=0)


def macro_wape(frame: pd.DataFrame, col: str) -> float:
    """Average of per-category WAPE: every medicine counts the same, whatever its volume."""
    return float(frame.groupby("category").apply(lambda g: wape(g["y_units"], g[col])).mean())


def interval(val: pd.DataFrame, test: pd.DataFrame, col: str) -> dict:
    """p10/p90 of actual ÷ predicted on validation. Forecast range = [point × low, point × high].

    `test_coverage` = share of 2019 actuals inside that range (should be near 0.8 if calibrated).
    """
    v = val[val[col] > 0]
    low, high = (v["y_units"] / v[col]).quantile([Q_LOW, Q_HIGH])
    inside = test["y_units"].between(test[col] * low, test[col] * high)
    return {"low": round(float(low), 3), "high": round(float(high), 3), "test_coverage": round(float(inside.mean()), 3)}


def score_rows(frame: pd.DataFrame, cols: list[str], h: int, split: str) -> list[dict]:
    out = []
    for col in cols:
        for c, g in frame.groupby("category"):
            out.append({"horizon": h, "split": split, "model": col, "category": c,
                        "MAE": mae(g["y_units"], g[col]), "WAPE": wape(g["y_units"], g[col])})
        out.append({"horizon": h, "split": split, "model": col, "category": "ALL (macro)",
                    "MAE": mae(frame["y_units"], frame[col]), "WAPE": macro_wape(frame, col)})
    return out


def run_horizon(df: pd.DataFrame, h: int, version: str):
    d = dataset(df, h)
    train = d[d.target_end <= TRAIN_END]
    val = d[(d.origin >= TRAIN_END) & (d.target_end <= VAL_END)].copy()
    trainval = d[d.target_end <= VAL_END]
    test = d[d.origin >= VAL_END].copy()

    # 1. Tune each model family on validation.
    best: dict[str, tuple[float, dict]] = {}
    for kind, params in GRID:
        val["pred"] = predict_units(make_model(kind, params).fit(train[FEATURES], train["y"]), val, h)
        score = macro_wape(val, "pred")
        if kind not in best or score < best[kind][0]:
            best[kind] = (score, params)
    for kind, (_, params) in best.items():
        val[kind] = predict_units(make_model(kind, params).fit(train[FEATURES], train["y"]), val, h)

    # 2. Refit on train+validation, score once on 2019.
    fitted = {k: make_model(k, p).fit(trainval[FEATURES], trainval["y"]) for k, (_, p) in best.items()}
    for kind, model in fitted.items():
        test[kind] = predict_units(model, test, h)

    cols = BASELINES + list(best)
    val_scores = {c: macro_wape(val, c) for c in cols}
    test_scores = {c: macro_wape(test, c) for c in cols}

    # 3. Chosen ML model = best on validation (never on test). Refit on everything and save.
    chosen = min(best, key=lambda k: val_scores[k])
    best_baseline = min(BASELINES, key=lambda k: val_scores[k])
    intervals = {"model": interval(val, test, chosen), "baseline": interval(val, test, SERVING_BASELINE)}
    final = make_model(chosen, best[chosen][1]).fit(d[FEATURES], d["y"])
    joblib.dump({"model": final, "features": FEATURES, "horizon": h, "kind": chosen,
                 "params": best[chosen][1], "version": version, "interval": intervals},
                ARTIFACTS / f"model-h{h}.joblib")

    meta = {
        "kind": chosen,
        "params": best[chosen][1],
        "trained_through": str(d["target_end"].max().date()),
        "val_macro_wape": val_scores,
        "test_macro_wape": test_scores,
        "val_mae": {c: mae(val["y_units"], val[c]) for c in cols},
        "test_mae": {c: mae(test["y_units"], test[c]) for c in cols},
        "test_wape_by_category": {
            c: {k: wape(g["y_units"], g[k]) for k in (chosen, best_baseline)} for c, g in test.groupby("category")
        },
        "interval": intervals,
        "best_baseline": best_baseline,
        "beats_baseline_val": val_scores[chosen] < val_scores[best_baseline],
        "beats_baseline_test": test_scores[chosen] < test_scores[best_baseline],
    }
    if chosen == "rf":
        meta["feature_importance"] = dict(zip(FEATURES, final.feature_importances_.round(3).tolist()))
    else:
        meta["coefficients"] = dict(zip(FEATURES, final[-1].coef_.round(3).tolist()))

    results = score_rows(val, cols, h, "validation") + score_rows(test, cols, h, "test")
    preds = test[["origin", "category", "y_units", *cols]].assign(horizon=h)
    return meta, results, preds


def main() -> None:
    ARTIFACTS.mkdir(exist_ok=True)
    df = load_daily()
    version = f"v{date.today():%Y%m%d}"
    metadata, results, preds = {"version": version, "horizons": {}}, [], []

    for h in HORIZONS:
        meta, res, pr = run_horizon(df, h, version)
        metadata["horizons"][h] = meta
        results += res
        preds.append(pr)
        print(f"\n== {h}-day horizon: macro WAPE (lower is better), chosen = {meta['kind']}")
        print(pd.DataFrame({"validation": meta["val_macro_wape"], "test (2019)": meta["test_macro_wape"]}).round(3))
        print("p10-p90 range (x point) and 2019 coverage:", meta["interval"])

    pd.DataFrame(results).to_csv(ARTIFACTS / "results.csv", index=False)
    pd.concat(preds).to_csv(ARTIFACTS / "test_predictions.csv", index=False)
    (ARTIFACTS / "metadata.json").write_text(json.dumps(metadata, indent=2))
    print(f"\nSaved models, results.csv, test_predictions.csv and metadata.json to {ARTIFACTS}")


if __name__ == "__main__":
    main()
