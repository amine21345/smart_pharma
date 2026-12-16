import pandas as pd


def moving_average_forecast(daily_sales: pd.Series, window: int = 7) -> pd.Series:
    """Predict each day as the mean of the previous `window` days (never uses the same day).

    `daily_sales` must be indexed by date, one row per day, missing days filled with 0.
    This is the benchmark every ML model has to beat.
    """
    return daily_sales.shift(1).rolling(window).mean()
