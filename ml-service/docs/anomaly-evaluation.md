# Anomaly detection: rule vs Isolation Forest (phase 12)

Reproduce with `uv run python -m ml_service.anomaly` (about 10 s; code in `src/ml_service/anomaly.py`, test in `tests/test_anomaly.py`). Every number below comes from that run.

**The anomalies scored in the precision/recall table are synthetic.** The Kaggle data has no labels, so we injected known anomalies into 2019 and measured how many each method finds. Real-world precision will be different.

## Methods

**Rule (robust z-score)**, per series and day *t*:

```
median = median of units on t-28 .. t-1         (today is never part of its own baseline)
mad    = median(|units - median|) on t-28 .. t-1
scale  = max(1.4826 * mad, 1 unit)               (1.4826 * MAD ≈ standard deviation for normal noise)
z      = (units_t - median) / scale              flag if |z| > threshold
```

The 1-unit floor guards against MAD = 0. N05C (68 % zero days) has median 0 and MAD 0 in 91 % of its 28-day windows, R03 in 2.8 %. Without the floor, any sale on those days would give z = ∞. The first 28 days of a series get no score.

**Isolation Forest** (scikit-learn, 200 trees, `random_state=0`), one per category, fit on pre-2019 days only. Per-day features: `units`, `ratio` = units ÷ max(28-day median, 1), `weekday` (0–6). The median is the same trailing one the rule uses, so no future data is involved. The plan also lists *adjustment count*, but the Kaggle data has no stock movements, so it is left out. The threshold is the 1 %, 2 % or 5 % quantile of the training anomaly scores: the forest flags about that share of the days it was trained on.

## Synthetic injection setup

- Series: the 8 ATC categories, test period 2019-01-01 → 2019-10-08, × 5 seeds (`np.random.default_rng([seed, category])`). That makes 40 series and 880 injected days.
- Per series: 1 **step change** (14 consecutive days × 0.3–0.5 or × 2–3), 4 **spikes** (+2 to 4 × the series' 2018 mean daily level L), 4 **drops** (the day keeps 0–20 % of its units). Dates are random and never overlap.
- The 26 days when the whole pharmacy sold nothing (see below) are excluded from injection and scoring. They are real anomalies, and counting them would mix real and synthetic labels. Other real oddities in 2019 are still there and count as false positives, so precision is slightly pessimistic for both methods.
- Scoring is per day, with all series pooled. Step changes count all 14 days as positives.

## Results (synthetic anomalies, 2019)

| Method | Precision | Recall | F1 | Flags | Recall spikes | Recall drops | Recall steps |
|---|---|---|---|---|---|---|---|
| rule \|z\|>3 | 0.388 | 0.222 | 0.282 | 503 | 0.819 | 0.038 | 0.104 |
| **rule \|z\|>4** | 0.493 | 0.162 | 0.244 | 290 | 0.662 | 0.000 | 0.066 |
| rule \|z\|>5 | 0.645 | 0.111 | 0.190 | 152 | 0.481 | 0.000 | 0.038 |
| iforest 1 % | 0.625 | 0.202 | 0.306 | 285 | 0.731 | 0.000 | 0.109 |
| iforest 2 % | 0.475 | 0.242 | 0.321 | 448 | 0.812 | 0.019 | 0.143 |
| iforest 5 % | 0.363 | 0.336 | 0.349 | 815 | 0.925 | 0.244 | 0.195 |

- **At the same alert volume, Isolation Forest wins.** `iforest 1 %` flags 285 days against the rule's 290 at \|z\|>4. It has higher precision (0.625 vs 0.493), higher recall (0.202 vs 0.162) and higher F1 (0.306 vs 0.244). Its F1 is also higher in each of the 5 seeds taken alone (0.302/0.217/0.361/0.287/0.352 vs 0.199/0.197/0.322/0.243/0.257).
- **Both methods find spikes and almost nothing else.** A single-day drop to zero is not extreme next to normal day-to-day noise. For N02BE, a day at 0 against a median of 35 gives only z ≈ −2.9. With 4 or more, the rule caught 0 drops. Step changes are caught only on their first days: after that, the trailing median catches up and the new level looks normal.
- **Sparse series are where both methods fail.** On N05C and R03, spike recall is 5–55 % and precision 17–50 %, because sales there are mostly 0–2 units with occasional orders of 20 or more.

## Real 2014–2019 data (no injections)

Flagged days per category (rule \|z\|>4, Isolation Forest 2 %):

| | M01AB | M01AE | N02BA | N02BE | N05B | N05C | R03 | R06 | Total |
|---|---|---|---|---|---|---|---|---|---|
| rule | 14 | 16 | 14 | 24 | 30 | 21 | **121** | 23 | 263 |
| iforest | 38 | 45 | 38 | 44 | 37 | 45 | 49 | 42 | 338 |

142 day×category pairs are flagged by both. 260 of the rule's 263 flags are spikes (z > 0).

**Closures.** On 26 days every category sold 0. They match Serbian public and religious holidays: Jan 1 and Jan 7 (Orthodox Christmas) most years, every Orthodox Easter Sunday (2014-04-20, 2015-04-12, 2016-05-01, 2017-04-16, 2018-04-08, 2019-04-28), May 1, and Dec 19 in every year 2014–2018. Dec 19 is St Nicholas Day, plausibly the owner's *slava*. Five days have no obvious holiday: 2017-02-13, 2017-10-09, 2018-12-06, 2018-12-08 and 2019-04-18. They could be closures or missing data. The rule flags only 2 of the 26 closure days (category z values around −3). Isolation Forest flags 18 of them, through the `ratio` feature.

**Possible stockouts / gaps.** Zero-sale days in normally busy categories while the pharmacy was open: M01AB 14, M01AE 10, N02BA 52, N05B 17. Neither method flags any of them. A single zero is within normal noise for these volumes. Without stock data we cannot tell a stockout from a quiet day.

**R03 (asthma/COPD).** R03 produces 46 % of the rule's flags. The series is lumpy: most days sell 0–2 units, but 8.3 % of days sell more than 15. With a median of 1 and MAD around 1, any such day reaches z > 10. Flags occur in every month, peaking in August–September. These look like real bulk or seasonal purchases, not errors. They would make up half the rule's "worth checking" list.

Sample of 10 flagged days (`flagged.sample(10, random_state=0)`), checked by hand:

| Date | Category | Units | 28-d median | z | Rule | IF | Judgment |
|---|---|---|---|---|---|---|---|
| 2014-08-11 Mon | N02BA | 9.2 | 3.0 | 2.7 | | ✓ | High but ordinary variation; false alarm |
| 2014-09-30 Tue | R03 | 22 | 1 | 14.2 | ✓ | ✓ | Part of a run of 10/22/11/2/11/25 at the end of Sep 2014: real seasonal/bulk demand |
| 2014-10-03 Fri | R03 | 11 | 1 | 6.7 | ✓ | | Same run |
| 2016-05-28 Sat | M01AB | 12.3 | 5.0 | 4.9 | ✓ | | Busy week (12, 8.3, 8.7, 12.3); no holiday; plausible real burst |
| 2017-01-29 Sun | N05C | 2.5 | 0.8 | 1.3 | | ✓ | Normal for N05C; false alarm (sparse series) |
| 2017-04-12 Wed | N05B | 10 | 4 | 4.05 | ✓ | | Borderline. The Wednesday before Orthodox Easter (Apr 16): pre-holiday buying is plausible |
| 2017-07-05 Wed | N05B | 20 | 5 | 4.05 | ✓ | ✓ | One-off; no cause found |
| 2017-10-09 Mon | N02BE | 0 | 35.4 | −2.9 | | ✓ | **Pharmacy closed** (every category 0), no holiday: closure or data gap. Real; the rule misses it |
| 2018-03-02 Fri | N02BA | 9.5 | 3.25 | 3.4 | | ✓ | Moderate rise (flu season?); weak |
| 2018-03-30 Fri | N05B | 33 | 10 | 4.4 | ✓ | ✓ | Large real spike, no known cause |

Of the 10: 1 is a confirmed real event (closure), 3–4 are real but explainable demand (R03 run, pre-Easter), 3 are one-off spikes worth a look, and 2 are noise (both from the forest only).

## Verdict

- **Isolation Forest beats the rule on the synthetic evaluation**: higher F1 at every matched alert budget and in every seed. On real data it is the only one of the two that catches closure days. By the plan's criterion, it stays.
- The margin is modest: F1 0.31 vs 0.24, and both methods miss nearly all drops and step changes. The forest also costs more to run: one model per medicine, trained offline, with an anomaly score that is harder to explain to staff than "4.4× the usual spread above the 28-day median".
- Recommendation: the **backend rule stays the primary, explainable alert** ("units vs 28-day median, z = …"). Isolation Forest is the second method in ml-service (a later endpoint could score per-day features the same way `main.py` serves forecasts). Two cheap rules would cover what both methods miss, without ML: "whole pharmacy sold 0 on a non-holiday" (closures and gaps) and "actual outside the p10–p90 forecast band" (drops and level shifts, from phase 11). Neither is evaluated here.

## For the backend rule

- Keep **\|z\| > 4**. At 3, F1 rises slightly (0.28 vs 0.24) but alerts go up 73 % and precision falls to 0.39. At 5, spike recall falls to 48 %.
- z must use **the scaled MAD (× 1.4826)**. With raw MAD, "\|z\| > 4" is really \|z\| > 2.7 on the scaled score: even \|z\| > 3 already gives 1.7× the alerts (503 vs 290).
- The window is the **28 days before t, excluding t**. Days with no sales count as 0 (same as `to_series`). Skip the first 28 days of a series.
- **MAD-zero guard**: divide by `max(1.4826 * MAD, 1 unit)`. Without it, N05C-like medicines (median and MAD both 0) would flag every day they sell anything.
- Expect about 3–4 alerts per medicine per year at this threshold (the 7 categories other than R03: 142 flags in 5.7 years). Lumpy medicines like R03 get about 21 a year, mostly real bulk purchases.
