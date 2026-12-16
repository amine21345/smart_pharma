# Phase 6: Python & data exploration (weeks 6–7, can start now)

**Goal:** understand the sales data before modelling it.

## Get the data
- [x] Download [Pharma Sales Data](https://www.kaggle.com/datasets/milanzdravkovic/pharma-sales-data) (needs a free Kaggle login) and unzip into `ml-service/data/`. Expect `salesdaily.csv`, `salesweekly.csv`, `salesmonthly.csv`, `saleshourly.csv`.
- [x] `data/` is gitignored. Note the download date in the README.

### What's in it (checked 2026-10-28)
- One pharmacy, 2014-01-02 → 2019-10-08: 2106 days, **no missing days, no nulls, no negative values**
- Files: daily (2106 rows), weekly (302), monthly (70), hourly (50,532)
- `datum` is the date column, formatted `M/D/YYYY` (hourly adds ` H:MM`; monthly is ISO). Parse it explicitly.
- These are **totals per category per period**, not individual sales: no prices, batches, stock or customers.
- Daily averages: N02BE ≈ 30 units/day; most others 3–9; N05C ≈ 0.6
- Zero-sale days: N05C 68%, R03 23%, R06 12%, the rest under 4%. Sparse categories will make WAPE harder to beat.
- The daily file's `Hour` column holds a sum (e.g. 248), not an hour. Ignore it.
- 8 sales columns, one per ATC drug category:

| Code | Category |
|------|----------|
| M01AB | Anti-inflammatory, acetic acid derivatives (e.g. diclofenac) |
| M01AE | Anti-inflammatory, propionic acid derivatives (e.g. ibuprofen) |
| N02BA | Analgesics, salicylic acid (e.g. aspirin) |
| N02BE | Analgesics, anilides/pyrazolones (e.g. paracetamol) |
| N05B | Anxiolytics |
| N05C | Hypnotics and sedatives |
| R03 | Drugs for obstructive airway diseases |
| R06 | Antihistamines |

- Daily and hourly files also have helper columns (year, month, hour, weekday). Rebuild them yourself from the date instead of trusting them.
- Values are often fractions (M01AE: 86% of days; M01AB, N02BE: 60%), probably partial packs. Don't assume whole numbers.

## Learn by doing (`uv run jupyter lab`, notebooks in `ml-service/notebooks/`)
1. [x] **Load and inspect:** `pd.read_csv`, `.head()`, `.info()`, `.describe()`. Look at dtypes and nulls.
2. [x] **Clean:** parse dates, sort, set the date as index, check for duplicate dates
3. [x] **Missing days:** `df.asfreq('D')` shows gaps. Count them per year. Are some long gaps (e.g. pharmacy closed)?
4. [x] **Reshape:** wide → long with `df.melt(...)` into `date, category, units`. The app's CSV import uses the same format.
5. [x] **Plot:** daily and weekly sales per category (matplotlib). Look for trend, seasons (antihistamines in spring?), weekday patterns.
6. [x] **Summaries:** mean/std per category, average by weekday and by month, share of zero days
7. [x] Write down 5 observations in `ml-service/notebooks/01-exploration.md`. They go into the final report.

## Code to keep (move out of the notebook when it works)
- [x] `src/ml_service/data.py`: `load_daily(path) -> DataFrame` (parsed, sorted, long format) and `to_series(df, category, freq='D')`
- [x] Test: loading a 5-row sample CSV in `tests/` gives the right dtypes and order

## Status (2026-10-28)
Done: `data.py` + `tests/test_data.py`, `notebooks/01-exploration.ipynb` (executed, with charts), findings and next-day baseline errors in `notebooks/01-exploration.md`. Read the notebook cell by cell to learn the pandas steps; phase 7 builds on it.

## Done when
You can load the data in one call, plot any category over time, and explain its gaps and seasonality.
