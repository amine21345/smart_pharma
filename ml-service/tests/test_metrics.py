import math

import pandas as pd

from ml_service.baseline import moving_average_forecast
from ml_service.metrics import mae, wape


def test_mae_and_wape():
    assert mae([10, 20], [12, 17]) == 2.5
    assert wape([10, 20], [12, 17]) == 5 / 30
    assert math.isnan(wape([0, 0], [1, 1]))


def test_baseline_uses_only_past_days():
    sales = pd.Series([1, 2, 3, 4], index=pd.date_range("2026-01-01", periods=4))
    pred = moving_average_forecast(sales, window=2)
    assert pred.isna().tolist()[:2] == [True, True]
    assert pred.iloc[2:].tolist() == [1.5, 2.5]
