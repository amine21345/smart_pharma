import numpy as np
import pandas as pd

from ml_service.anomaly import robust_z


def series(seed=0, days=200):
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2019-01-01", periods=days, freq="D")
    return pd.Series(rng.poisson(10, days).astype(float), index=idx)


def test_score_never_sees_the_future():
    s = series()
    t = s.index[100]
    future_changed = s.copy()
    future_changed[future_changed.index > t] = 999
    pd.testing.assert_series_equal(robust_z(s).loc[:t, "z"], robust_z(future_changed).loc[:t, "z"])


def test_injected_spike_is_flagged_and_zero_mad_is_floored():
    s = series()
    s.iloc[120] += 40  # ~4x a normal day
    z = robust_z(s)["z"]
    assert abs(z.iloc[120]) > 4
    assert (z.drop(s.index[120]).abs() > 4).sum() == 0  # plain Poisson noise is not flagged

    sparse = pd.Series(0.0, index=s.index)
    sparse.iloc[50] = 1  # median and MAD of the last 28 days are 0
    assert robust_z(sparse)["z"].iloc[50] == 1  # floored MAD, not inf
