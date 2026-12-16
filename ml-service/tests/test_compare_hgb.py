import numpy as np
import pandas as pd

from ml_service import compare_hgb, train
from ml_service.data import CATEGORIES


def test_split_follows_train_boundaries_and_runs_on_a_tiny_slice():
    rng = np.random.default_rng(0)
    dates = pd.date_range("2016-10-01", "2019-02-28", freq="D")
    df = pd.DataFrame([(d, c, float(u)) for c in CATEGORIES for d, u in zip(dates, rng.poisson(5, len(dates)))],
                      columns=["date", "category", "units"])

    tr, val, trainval, test = compare_hgb.split(train.dataset(df, 7))
    assert tr.target_end.max() <= train.TRAIN_END
    assert val.origin.min() >= train.TRAIN_END and val.target_end.max() <= train.VAL_END
    assert test.origin.min() >= train.VAL_END and trainval.target_end.max() <= train.VAL_END

    point, _, ranges = compare_hgb.run_horizon(
        df, 7, hgb_grid=[{"max_leaf_nodes": 2, "min_samples_leaf": 100}], rest_grid=[("ridge", {"alpha": 1000})]
    )
    assert list(point.index) == ["ma7", "last_year", "ridge", "hgb"] and point.notna().all().all()
    assert all(0 <= r[s]["coverage"] <= 1 for r in ranges.values() for s in ("val", "2019"))
