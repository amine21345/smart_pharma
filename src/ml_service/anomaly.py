"""Phase 12: flag unusual sales days, robust z-score rule vs Isolation Forest.

    uv run python -m ml_service.anomaly

The Kaggle data has no labelled anomalies, so the comparison uses SYNTHETIC ones: spikes, drops and
step changes injected into the 2019 test series at seeded-random dates. Results are in
docs/anomaly-evaluation.md. Day t is only ever compared with days before t (no leakage).
"""

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

from ml_service.data import CATEGORIES, load_daily, to_series

WINDOW = 28  # trailing days the rule compares with (t-28 .. t-1)
MAD_SCALE = 1.4826  # MAD * 1.4826 ~ standard deviation for normal data, so z reads like a z-score
MIN_MAD = 1.0  # units: floor for sparse series where median and MAD of 28 days are both 0
TEST_START = pd.Timestamp("2019-01-01")
IF_FEATURES = ["units", "ratio", "weekday"]  # plan also lists adjustment count: not in Kaggle data
Z_THRESHOLDS = (3, 4, 5)
IF_RATES = (0.01, 0.02, 0.05)  # share of training days the forest's threshold flags
SEEDS = range(5)
STEP_DAYS = 14
N_SPIKES = N_DROPS = 4


def robust_z(s: pd.Series) -> pd.DataFrame:
    """Per day: trailing 28-day median, scaled MAD (floored at MIN_MAD) and z. NaN for the first 28 days."""
    past = s.shift(1).rolling(WINDOW)  # shift(1): today never enters its own baseline
    median = past.median()
    mad = past.apply(lambda w: np.median(np.abs(w - np.median(w))), raw=True)
    scaled = (mad * MAD_SCALE).clip(lower=MIN_MAD)
    return pd.DataFrame({"units": s, "median": median, "mad": scaled, "z": (s - median) / scaled})


def if_features(s: pd.Series) -> pd.DataFrame:
    r = robust_z(s)
    return pd.DataFrame(
        {"units": s, "ratio": s / r["median"].clip(lower=MIN_MAD), "weekday": s.index.day_of_week},
        index=s.index,
    ).iloc[WINDOW:]


def fit_forest(s: pd.Series) -> tuple[IsolationForest, np.ndarray]:
    """Isolation Forest on pre-2019 days only; returns it with its training scores (for thresholds)."""
    train = if_features(s)[lambda f: f.index < TEST_START]
    forest = IsolationForest(n_estimators=200, random_state=0).fit(train[IF_FEATURES])
    return forest, forest.score_samples(train[IF_FEATURES])


def forest_flags(forest, train_scores, s: pd.Series, rate: float) -> pd.Series:
    f = if_features(s)
    return pd.Series(forest.score_samples(f[IF_FEATURES]) < np.quantile(train_scores, rate), f.index)


def closed_days(wide: pd.DataFrame) -> pd.DatetimeIndex:
    """Days where every category sold 0: the pharmacy was shut (holidays, see the doc)."""
    return wide.index[wide.sum(axis=1) == 0]


def inject(s: pd.Series, rng, skip: pd.DatetimeIndex) -> tuple[pd.Series, pd.Series]:
    """SYNTHETIC anomalies in 2019: 1 step change (14 days), 4 spikes, 4 drops. Returns (series, label).

    Sizes are relative to the series' 2018 mean daily level L: spike adds 2-4 L, drop keeps 0-20 %,
    step multiplies by 0.3-0.5 or 2-3. Labels are '' or the anomaly type.
    """
    s = s.copy()
    label = pd.Series("", index=s.index)
    level = s.loc["2018"].mean()
    days = s.index[(s.index >= TEST_START) & ~s.index.isin(skip)]

    start = rng.integers(0, len(days) - STEP_DAYS)
    step = days[start : start + STEP_DAYS]
    s[step] *= rng.choice([rng.uniform(0.3, 0.5), rng.uniform(2, 3)])
    label[step] = "step"

    free = days[~days.isin(step)]
    picked = rng.choice(free, N_SPIKES + N_DROPS, replace=False)
    for d in picked[:N_SPIKES]:
        s[d] += rng.uniform(2, 4) * level
        label[d] = "spike"
    for d in picked[N_SPIKES:]:
        s[d] *= rng.uniform(0, 0.2)
        label[d] = "drop"
    return s, label


def scores(flag: pd.Series, label: pd.Series) -> dict:
    tp = (flag & (label != "")).sum()
    p = tp / flag.sum() if flag.sum() else float("nan")
    r = tp / (label != "").sum()
    out = {"precision": p, "recall": r, "f1": 2 * p * r / (p + r) if tp else 0.0, "flags": flag.sum()}
    for kind in ("spike", "drop", "step"):
        out[f"recall_{kind}"] = flag[label == kind].mean()
    return out


def evaluate(df: pd.DataFrame) -> pd.DataFrame:
    """Pool every category and seed, then score each method on 2019 days (closed days excluded)."""
    wide = df.pivot(index="date", columns="category", values="units")
    skip = closed_days(wide)
    flags, labels = {}, []
    for c in CATEGORIES:
        clean = to_series(df, c)
        forest, train_scores = fit_forest(clean)  # fit on real pre-2019 data, never sees injections
        for seed in SEEDS:
            s, label = inject(clean, np.random.default_rng([seed, CATEGORIES.index(c)]), skip)
            test = s.index[(s.index >= TEST_START) & ~s.index.isin(skip)]
            labels.append(label[test])
            z = robust_z(s)["z"][test]
            for t in Z_THRESHOLDS:
                flags.setdefault(f"rule |z|>{t}", []).append(z.abs() > t)
            for rate in IF_RATES:
                flags.setdefault(f"iforest {rate:.0%}", []).append(
                    forest_flags(forest, train_scores, s, rate)[test]
                )
    label = pd.concat(labels, ignore_index=True)
    return pd.DataFrame(
        {m: scores(pd.concat(f, ignore_index=True), label) for m, f in flags.items()}
    ).T


def real_flags(df: pd.DataFrame, z_max: float = 4, rate: float = 0.02) -> pd.DataFrame:
    """Every day the rule or the forest flags on the real 2014-2019 data (no injections)."""
    wide = df.pivot(index="date", columns="category", values="units")
    parts = []
    for c in CATEGORIES:
        s = to_series(df, c)
        r = robust_z(s).iloc[WINDOW:]
        forest, train_scores = fit_forest(s)
        r["rule"] = r["z"].abs() > z_max
        r["iforest"] = forest_flags(forest, train_scores, s, rate)
        r["category"] = c
        parts.append(r[r["rule"] | r["iforest"]])
    out = pd.concat(parts).rename_axis("date").reset_index()
    out["store_total"] = out["date"].map(wide.sum(axis=1))
    out["weekday"] = out["date"].dt.day_name().str[:3]
    return out


def main():
    df = load_daily()
    pd.set_option("display.width", 160)
    print("SYNTHETIC anomalies injected into 2019 (8 categories x 5 seeds), day-level scores:")
    print(evaluate(df).round(3).to_string())

    flagged = real_flags(df)
    print("\nReal 2014-2019 data: flagged days per category (rule |z|>4, iforest 2%)")
    print(flagged.groupby("category")[["rule", "iforest"]].sum().to_string())
    both = flagged["rule"] & flagged["iforest"]
    print(f"total rule {flagged['rule'].sum()}, iforest {flagged['iforest'].sum()}, both {both.sum()}")
    cols = ["date", "weekday", "category", "units", "median", "z", "rule", "iforest", "store_total"]
    print("\nSample of 10 flagged days (seed 0):")
    print(flagged.sample(10, random_state=0).sort_values("date")[cols].round({"units": 2, "median": 2, "z": 2, "store_total": 1}).to_string(index=False))


if __name__ == "__main__":
    main()
