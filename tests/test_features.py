import numpy as np
import pandas as pd

from ml_service.features import FEATURES, YEAR, build_rows

DAYS = 900


def series(seed=0):
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2015-01-01", periods=DAYS, freq="D")
    return pd.Series(rng.poisson(5, DAYS).astype(float), index=idx)


def test_target_is_sum_of_next_h_days():
    s = series()
    rows = build_rows(s, 7)
    t = s.index[500]
    assert rows.loc[t, "y_units"] == s.iloc[501:508].sum()
    assert np.isclose(rows.loc[t, "y"] * rows.loc[t, "scale"] * 7, rows.loc[t, "y_units"])


def test_features_never_see_the_future():
    s = series()
    t = s.index[600]
    before = build_rows(s, 30).loc[t, FEATURES]

    future_changed = s.copy()
    future_changed[future_changed.index > t] = 999  # wildly different future
    after = build_rows(future_changed, 30).loc[t, FEATURES]

    pd.testing.assert_series_equal(before, after)


def test_last_year_window_is_same_weekdays_one_year_earlier():
    s = series()
    rows = build_rows(s, 14)
    i = 700
    t = s.index[i]
    expected_mean = s.iloc[i + 1 - YEAR : i + 15 - YEAR].mean()
    assert np.isclose(rows.loc[t, "ly_window"] * rows.loc[t, "scale"], expected_mean)
