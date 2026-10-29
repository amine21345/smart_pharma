import pandas as pd
import pytest

from ml_service.data import CATEGORIES, load_daily, to_series

HEADER = "datum," + ",".join(CATEGORIES) + ",Year,Month,Hour,Weekday Name\n"


def write_csv(tmp_path, rows):
    path = tmp_path / "salesdaily.csv"
    path.write_text(HEADER + "".join(rows))
    return path


def row(date, n02be=1.5, rest=0):
    values = [n02be if c == "N02BE" else rest for c in CATEGORIES]
    return f"{date}," + ",".join(map(str, values)) + ",2014,1,0,Monday\n"


def test_load_daily_returns_sorted_long_table(tmp_path):
    # Out of order on purpose, US-style dates; 1/10 must sort after 1/2.
    path = write_csv(tmp_path, [row("1/10/2014", 3.25), row("1/2/2014", 1.5)])

    df = load_daily(path)

    assert list(df.columns) == ["date", "category", "units"]
    assert len(df) == 2 * len(CATEGORIES)
    assert pd.api.types.is_datetime64_any_dtype(df["date"])
    n02be = df[df.category == "N02BE"]
    assert n02be["date"].dt.day.tolist() == [2, 10]
    assert n02be["units"].tolist() == [1.5, 3.25]  # fractional units kept


def test_load_daily_rejects_bad_data(tmp_path):
    with pytest.raises(ValueError, match="duplicate"):
        load_daily(write_csv(tmp_path, [row("1/2/2014"), row("1/2/2014")]))
    with pytest.raises(ValueError, match="negative"):
        load_daily(write_csv(tmp_path, [row("1/2/2014", -1)]))


def test_to_series_is_daily_and_fills_gaps_with_zero(tmp_path):
    df = load_daily(write_csv(tmp_path, [row("1/2/2014", 2), row("1/4/2014", 5)]))

    s = to_series(df, "N02BE")

    assert s.index.freqstr == "D"
    assert s.tolist() == [2, 0, 5]
