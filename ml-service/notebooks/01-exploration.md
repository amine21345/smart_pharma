# 01: Exploration findings

Source: `01-exploration.ipynb`, run on the Kaggle "Pharma Sales Data" `salesdaily.csv` (2014-01-02 → 2019-10-08, 2106 days, 8 ATC categories, no missing days).

## 1. One category dominates
N02BE (paracetamol-type analgesics) sells **29.9 units/day**, 3× more than the next (N05B, 8.9). The other categories sell 3–6 a day, and N05C only 0.6. Errors in units (MAE) aren't comparable across categories; compare WAPE.

## 2. Strong and different seasons
Busiest month relative to each category's average:

| Category | Peak | Low | Likely reason |
|----------|------|-----|---------------|
| R06 antihistamines | Apr–Jun (×1.6–1.7) | Nov–Feb (×0.5) | allergy season |
| N02BE analgesics | Oct–Jan (×1.3–1.4) | Jun–Aug (×0.65) | cold/flu season |
| R03 airway drugs | Oct–Jan (×1.2–1.4) | Jul–Aug (×0.55) | respiratory season |
| M01AB, M01AE, N05B | flat (×0.9–1.2) | | |

→ Month or week-of-year features matter. A model needs at least one full year of history before it sees each season.

## 3. Weekday effects split into two groups
- Painkillers and anti-inflammatories (M01AB, M01AE, N02BE, R06) sell **~12% more on Sat/Sun**.
- Anxiolytics and hypnotics (N05B, N05C) drop on **Sunday (×0.65 / ×0.56)**. These are likely prescription-driven, and there are fewer prescriptions on Sundays.

→ A day-of-week feature is worth adding, especially for daily forecasts.

## 4. Sparse categories
N05C has zero sales on **68%** of days, R03 on 23%, R06 on 12%. Day-level forecasts for these are mostly noise. Forecasting sums over 7/14/30 days (the planned horizons) is much more realistic than predicting single days.

## 5. Level shifts between years
Average N02BE per day: 25.5 (2014) → 36.4 (2016) → 25.4 (2017) → 30.8 (2018). The level moves by ±30% from year to year, so features based on recent sales (last 7/28 days) should matter more than the long-term average.

## 6. Baseline to beat (next-day forecast, test period 2019-01-01 → 2019-10-08)

| Category | MAE MA-7 | WAPE MA-7 | WAPE last week |
|----------|---------:|----------:|---------------:|
| N02BE | 9.07 | **0.32** | 0.38 |
| N05B | 3.45 | 0.40 | 0.51 |
| M01AE | 1.66 | 0.43 | 0.58 |
| M01AB | 2.38 | 0.44 | 0.58 |
| R06 | 1.82 | 0.48 | 0.65 |
| N02BA | 1.60 | 0.51 | 0.66 |
| R03 | 5.56 | 0.80 | 1.07 |
| N05C | 0.91 | **1.30** | 1.56 |

- The 7-day moving average beats "same day last week" in every category.
- These are **next-day** errors. Phase 7 forecasts 7/14/30-day sums, so the baseline has to be recomputed for those horizons (sums smooth out noise, so expect lower WAPE).

## Data caveats for the report
- Totals per category, not individual products; there are no stock levels, so out-of-stock days look like zero demand.
- Values are fractional (partial packs), and the app stores quantities as `numeric(10,2)` for this reason.
- One pharmacy in one location, so seasonal patterns may not transfer to others.
