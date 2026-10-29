"""Turn one daily sales series into (features, target) rows for forecasting.

A row is a forecast origin `t`: the last day whose sales are known. The target is units sold over
the next `h` days (t+1 .. t+h). Features only use sales up to and including `t`.

Everything is divided by the series' own recent level (`scale`), so one model can be trained on
all categories at once and later applied to any medicine, whatever its sales volume.
"""

import numpy as np
import pandas as pd

HORIZONS = (7, 14, 30)
SCALE_DAYS = 91  # long enough that sparse series rarely have a 0 average
MIN_SCALE = 0.1  # units/day floor so near-dead series don't divide by ~0
YEAR = 364  # 52 weeks: last year's window covers the same weekdays

FEATURES = [
    "last_1",  # yesterday's sales
    "mean_7",
    "mean_28",
    "std_28",
    "zero_28",  # share of zero-sale days in the last 28
    "ly_window",  # same h-day window one year earlier
    "ly_season",  # last year's window vs last year's level: how seasonal this window is
    "season_sin",  # time of year of the window's midpoint
    "season_cos",
]


def build_rows(s: pd.Series, h: int) -> pd.DataFrame:
    """Features + target for every origin of a daily series (NaN where history/future is too short).

    Columns: FEATURES, `scale` (units/day), `y` (target / (scale*h)), `y_units` (target in units).
    """
    s = s.asfreq("D", fill_value=0).astype(float)
    scale = s.rolling(SCALE_DAYS).mean().clip(lower=MIN_SCALE)
    window_mean = s.rolling(h).mean()
    ly_window = window_mean.shift(YEAR - h)  # mean of days t+1-YEAR .. t+h-YEAR
    ly_level = s.rolling(SCALE_DAYS).mean().shift(YEAR).clip(lower=MIN_SCALE)
    day_of_year = (s.index + pd.Timedelta(days=(h + 1) / 2)).day_of_year

    rows = pd.DataFrame(
        {
            "last_1": s / scale,
            "mean_7": s.rolling(7).mean() / scale,
            "mean_28": s.rolling(28).mean() / scale,
            "std_28": s.rolling(28).std() / scale,
            "zero_28": (s == 0).astype(float).rolling(28).mean(),
            "ly_window": ly_window / scale,
            "ly_season": ly_window / ly_level,
            "season_sin": np.sin(2 * np.pi * day_of_year / 365.25),
            "season_cos": np.cos(2 * np.pi * day_of_year / 365.25),
            "scale": scale,
        },
        index=s.index,
    )
    rows["y_units"] = s.rolling(h).sum().shift(-h)  # sum of t+1 .. t+h
    rows["y"] = rows["y_units"] / (scale * h)
    return rows
