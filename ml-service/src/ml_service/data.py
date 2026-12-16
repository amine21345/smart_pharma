from pathlib import Path

import pandas as pd

DATA_DIR = Path(__file__).resolve().parents[2] / "data"

# ATC drug categories in the Kaggle "Pharma Sales Data" files, one column each.
CATEGORIES = ["M01AB", "M01AE", "N02BA", "N02BE", "N05B", "N05C", "R03", "R06"]


def load_daily(path: str | Path = DATA_DIR / "salesdaily.csv") -> pd.DataFrame:
    """Kaggle salesdaily.csv (wide, one column per category) -> long table.

    Returns columns `date, category, units`, sorted by category then date.
    The file's Year/Month/Hour/Weekday helper columns are dropped: derive them from `date`.
    """
    wide = pd.read_csv(path)
    wide["date"] = pd.to_datetime(wide["datum"], format="%m/%d/%Y")

    if wide["date"].duplicated().any():
        raise ValueError(f"{path}: duplicate dates")
    if (wide[CATEGORIES] < 0).any().any():
        raise ValueError(f"{path}: negative units")

    long = wide.melt(id_vars="date", value_vars=CATEGORIES, var_name="category", value_name="units")
    return long.sort_values(["category", "date"], ignore_index=True)


def to_series(df: pd.DataFrame, category: str) -> pd.Series:
    """One category as a daily series. Days with no row count as 0 sales."""
    s = df.loc[df["category"] == category].set_index("date")["units"]
    return s.asfreq("D", fill_value=0).rename(category)
