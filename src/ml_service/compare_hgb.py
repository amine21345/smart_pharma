"""Optional items from phases 7 and 11: HistGradientBoosting as a point model and as a quantile model.

    uv run python -m ml_service.compare_hgb      # ~3 min; prints tables, writes nothing

Same data, features, time split and metrics as `ml_service.train` (imported, not copied):
1. Point model: HGB tuned on validation, compared with ma7, last_year, Ridge and RF (macro WAPE, MAE).
2. Ranges: HGB with loss="quantile" (alpha 0.1 / 0.9) vs train.interval (p10/p90 of actual / Ridge
   on validation). Coverage of p10-p90 on validation and 2019 (target 80 %) + mean width in units.
Results and verdict: docs/hgb-comparison.md. Does not touch artifacts/ or the served model.
"""

import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from ml_service import train
from ml_service.data import load_daily
from ml_service.features import FEATURES, HORIZONS
from ml_service.metrics import mae

# First grid was (7, 31) x (20, 100); its winner sat on the small-tree edge, so it was extended
# (validation only). Small trees win: the scaled features leave little non-linearity to learn.
HGB_GRID = [{"max_leaf_nodes": n, "min_samples_leaf": m} for n in (2, 3, 7, 31) for m in (100, 300, 1000)]
HGB_FIXED = {"learning_rate": 0.05, "max_iter": 300, "early_stopping": False, "random_state": 0}


def make_hgb(params: dict, quantile: float | None = None) -> HistGradientBoostingRegressor:
    loss = {"loss": "quantile", "quantile": quantile} if quantile is not None else {}
    return HistGradientBoostingRegressor(**HGB_FIXED, **params, **loss)


def split(d: pd.DataFrame):
    """train.run_horizon's split, same boundaries (it is inline there, so it can't be imported)."""
    train_ = d[d.target_end <= train.TRAIN_END]
    val = d[(d.origin >= train.TRAIN_END) & (d.target_end <= train.VAL_END)].copy()
    trainval = d[d.target_end <= train.VAL_END]
    test = d[d.origin >= train.VAL_END].copy()
    return train_, val, trainval, test


def range_scores(frame: pd.DataFrame, low: pd.Series, high: pd.Series) -> dict:
    return {"coverage": float(frame["y_units"].between(low, high).mean()), "width": float((high - low).mean())}


def run_horizon(df: pd.DataFrame, h: int, hgb_grid=HGB_GRID, rest_grid=train.GRID):
    d = train.dataset(df, h)
    tr, val, trainval, test = split(d)

    # 1. Point models: tune each family on validation (lower macro WAPE), refit on train+val, score 2019.
    makers = [(k, p, lambda p=p, k=k: train.make_model(k, p)) for k, p in rest_grid]
    makers += [("hgb", p, lambda p=p: make_hgb(p)) for p in hgb_grid]
    best: dict[str, tuple[float, dict, object]] = {}
    for kind, params, make in makers:
        pred = train.predict_units(make().fit(tr[FEATURES], tr["y"]), val, h)
        score = train.macro_wape(val.assign(pred=pred), "pred")
        if kind not in best or score < best[kind][0]:
            best[kind] = (score, params, make)
    for kind, (_, _, make) in best.items():
        val[kind] = train.predict_units(make().fit(tr[FEATURES], tr["y"]), val, h)
        test[kind] = train.predict_units(make().fit(trainval[FEATURES], trainval["y"]), test, h)

    cols = train.BASELINES + list(best)
    point = pd.DataFrame({
        "val WAPE": {c: train.macro_wape(val, c) for c in cols},
        "2019 WAPE": {c: train.macro_wape(test, c) for c in cols},
        "val MAE": {c: mae(val["y_units"], val[c]) for c in cols},
        "2019 MAE": {c: mae(test["y_units"], test[c]) for c in cols},
    })
    params = {k: p for k, (_, p, _) in best.items()}

    # 2. Ranges. Empirical: ratios from validation residuals of Ridge (what main.py serves).
    emp = train.interval(val, test, "ridge")
    ranges = {
        "empirical (Ridge ratios)": {
            "val": range_scores(val, val["ridge"] * emp["low"], val["ridge"] * emp["high"]),
            "2019": range_scores(test, test["ridge"] * emp["low"], test["ridge"] * emp["high"]),
        }
    }
    # Quantile HGB, best point-HGB settings: fit on train -> validation; refit on train+val -> 2019.
    qhgb = {}
    for name, fit_on, frame in (("val", tr, val), ("2019", trainval, test)):
        lo, hi = (
            train.predict_units(make_hgb(params["hgb"], q).fit(fit_on[FEATURES], fit_on["y"]), frame, h)
            for q in (train.Q_LOW, train.Q_HIGH)
        )
        lo, hi = lo.clip(upper=hi), hi.clip(lower=lo)  # two separate models can cross: keep low <= high
        qhgb[name] = range_scores(frame, lo, hi)
    ranges["quantile HGB"] = qhgb
    return point, params, ranges


def main() -> None:
    df = load_daily()
    for h in HORIZONS:
        point, params, ranges = run_horizon(df, h)
        print(f"\n== {h}-day horizon (validation picks params; 2019 scored once). Params: {params}")
        print(point.round(3))
        print(pd.DataFrame({(m, s): v for m, r in ranges.items() for s, v in r.items()}).T.round(4))


if __name__ == "__main__":
    main()
