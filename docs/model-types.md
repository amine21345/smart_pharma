# Model types: how each one works and how they differ

Read [ml-fundamentals.md](ml-fundamentals.md) first. This covers every model this project uses, tried, or plans to use:

| # | Model | Status in SmartPharma |
|---|---|---|
| 0 | Baselines (`ma7`, `last_year`) | Used: the benchmark, and the fallback for short histories |
| 1 | Linear regression | The idea behind Ridge |
| 2 | **Ridge regression** | **Used: the production model** |
| 3 | Decision tree | The building block of 4 and 5 |
| 4 | Random forest | Tried in phase 7: about as good as Ridge, not better on validation |
| 5 | Gradient boosting (`HistGradientBoostingRegressor`) | Compared, not adopted: point and quantile versions ([hgb-comparison.md](hgb-comparison.md)) |
| 6 | Quantile models | Planned in phase 11 (forecast ranges) |
| 7 | Isolation forest | Planned in phase 12 (anomaly detection) |

All examples use one feature, `mean_7` (average sales of the last 7 days), to predict next week's sales. The real models use all 9 features the same way.

---

## 0. Baselines: rules, not learning

```python
ma7       = mean(last 7 days) * h                 # same pace as last week
last_year = sales in the same h days 52 weeks ago # same period last year
```

Nothing is learned; a person wrote the formula. They exist so every model has something to beat, and they're also what the API answers with when a medicine has less than 455 days of history.

## 1. Linear regression

**Idea:** the prediction is a weighted sum of the features plus a constant.

```
next_week = w × mean_7 + b
```

**How it learns:** it tries to find the `w` and `b` that make the **sum of squared errors** over all training rows as small as possible ("least squares"). For a weighted sum, a formula gives the best values directly; no trial and error is needed.

**Tiny example:** past rows (`mean_7`, actual next week): (10, 75), (20, 145), (30, 205). The best line is about `next_week = 6.5 × mean_7 + 11.7`. For `mean_7 = 25` it predicts 174.

**Why square the errors?** Being off by 20 counts 4× as much as being off by 10, so big misses are punished hard. Squaring is also what makes the exact formula possible.

- **Good:** fast, explainable ("each unit of last week's pace adds 6.5 to next week"), and it **extrapolates**: if sales grow beyond anything seen in training, the line keeps going.
- **Bad:** it can only draw straight lines (unless you build curved features yourself). With many correlated features, the weights can become huge and unstable: `mean_7` and `mean_28` carry almost the same information, so the model might give +50 to one and −49 to the other.

## 2. Ridge regression

**Idea:** linear regression plus a penalty on big weights.

```
minimize:  sum of squared errors  +  alpha × (w1² + w2² + … )
```

**How it learns:** the same as linear regression, but every weight now "costs" something. A weight only grows if it reduces the error by more than it costs. This fixes the +50/−49 problem: the model shares the weight sensibly (+0.5 and +0.5).

**`alpha` controls the trade-off:**
- `alpha = 0`: plain linear regression.
- `alpha` very large: all weights close to 0, so it predicts roughly the average for everyone.
- **We tune it on validation** (tried 1, 10, 100, 1000, 10000 and picked 1000).

**Why `StandardScaler` first:** the penalty compares weights with each other, so the features must be on the same scale (mean 0, spread 1). Otherwise a feature measured in big numbers would get an unfairly small weight. That's why the code is `make_pipeline(StandardScaler(), Ridge(...))`.

- **Good:** everything linear regression offers, but stable, and less prone to fitting noise.
- **Bad:** still straight lines only.
- **In the project:** chosen at all 3 horizons, because it was the best on validation and is the easiest to explain.

## 3. Decision tree

**Idea:** a chain of yes/no questions learned from data. The prediction is the **average of the training rows that end up in the same final box (leaf)**.

```
mean_7 < 18 ?
├─ yes → mean_7 < 9 ?
│        ├─ yes → predict 52    (average of the 400 training rows here)
│        └─ no  → predict 96
└─ no  → winter ?
         ├─ yes → predict 210
         └─ no  → predict 160
```

**How it learns (greedy splitting):**
1. Start with all training rows in one box.
2. Try every feature and every cut point ("`mean_7 < 18`?", "`mean_7 < 19`?"…). For each, split the rows into two groups and measure how close each group's rows are to their own average (squared error again).
3. Keep the split that reduces the error the most.
4. Repeat inside each group, until a stopping rule: maximum depth, or too few rows left (`min_samples_leaf`).

- **Good:** learns **non-linear** patterns and interactions ("high pace *and* winter → much higher") without you building curved features. Easy to draw. Needs no scaling.
- **Bad:**
  - **It memorizes easily.** With no limits it keeps splitting until every leaf holds a single row, which is perfect on training data and bad on new data. On our data: **0.000 training error, 0.305 on 2019**, worse than the baseline.
  - **It can't extrapolate.** A prediction is always an average of training values, so if a medicine sells more than ever before, the tree can't predict above the highest leaf.
  - Unstable: a few different rows can change the whole tree.

## 4. Random forest

**Idea:** build hundreds of different trees and **average** their predictions. Each tree makes different mistakes, and averaging cancels much of them out ("wisdom of the crowd").

**How the trees are made different:**
1. **Bootstrap sample:** each tree trains on a random sample of the rows, drawn with replacement (some rows twice, some not at all).
2. **Random features:** at each split, a tree may only choose among a random subset of the features.

Each tree is allowed to be deep (it overfits a bit), and the averaging smooths that out.

- **Good:** much more accurate and stable than one tree; non-linear; little tuning needed. It can also report **feature importance**: how much each feature reduced the error across all trees.
- **Bad:** hundreds of trees can't be read like a formula; slower and bigger to store; still **can't extrapolate** above the training values. Dividing by `scale` softens this, because the model predicts relative to the recent level rather than in raw units.
- **In the project:** 300 trees, `min_samples_leaf` tuned to 5 or 20. On validation it was about as good as Ridge but not better, so the simpler model won.

## 5. Gradient boosting (`HistGradientBoostingRegressor`)

**Idea:** also many trees, but built **one after another, each fixing the previous ones' mistakes**, instead of independently.

**How it learns:**
1. Start with a simple guess: the average (say 100).
2. Compute every row's error (actual − prediction): +20, −10, +5…
3. Train a **small** tree to predict those errors.
4. Add a fraction of that tree's output to the prediction (the **learning rate**, e.g. 0.1, so each step corrects only a little).
5. Repeat for hundreds of rounds. Each new tree focuses on what's still wrong.

"Hist" means it first groups each feature's values into at most 255 bins, which makes it very fast on large data.

- **Good:** often the most accurate model on table-shaped data like ours; fast; handles missing values. It can be trained for other goals, such as **quantiles** (section 6).
- **Bad:** more settings to tune (rounds, learning rate, depth), easier to overfit if tuned carelessly, not readable as a formula, and **no extrapolation** (it's trees).

## 6. Quantile models (forecast ranges, phase 11)

Every model above predicts **one number**: roughly the expected value. A pharmacy also needs to know "how high could it plausibly go?" to size safety stock.

A **quantile model** is trained to predict, for example, the **90th percentile**: a value that actual sales should exceed only 10 % of the time. The trick is the error it minimizes (the "pinball loss"):
- predicting too **low** costs 9×
- predicting too **high** costs 1×

So the model learns to aim high, exactly enough that it's beaten about 10 % of the time. Training one at 10 % and one at 90 % gives a range: "between 120 and 210 units, most likely 160".

`HistGradientBoostingRegressor(loss="quantile", quantile=0.9)` does this. Phase 11 starts with a simpler method (the spread of past errors around Ridge's forecast), and only uses quantile boosting if its ranges turn out better calibrated on validation.

## 7. Isolation forest (anomaly detection, phase 12)

A different kind of model: **unsupervised**. There's no target `y`; nobody has labeled which days were "anomalies".

**Idea:** unusual points are easy to separate from the rest.

**How it works:**
1. Build many random trees: pick a random feature and a random cut point, split, and repeat.
2. Count how many splits it takes to **isolate** each point alone in its own box.
3. A normal day sits among many similar days, so it takes many splits. A strange day (a sudden spike) gets isolated in just a few.
4. Few splits on average across the trees → high anomaly score.

- **Good:** needs no labels; works with several features at once.
- **Bad:** the score says "unusual", not "wrong". A real holiday rush scores like a data-entry error. That's why phase 12 shows alerts as "worth checking" and measures precision/recall on anomalies we insert ourselves.

---

## Side by side

| | Linear / Ridge | Decision tree | Random forest | Gradient boosting | Isolation forest |
|---|---|---|---|---|---|
| Shape of what it learns | straight lines (weighted sum) | yes/no boxes | average of many boxed trees | sum of many small correcting trees | how easy a point is to isolate |
| Learns from | features + target | features + target | features + target | features + target | features only (no target) |
| Explainable? | yes: one weight per feature | yes, if small | partly: feature importance | partly: feature importance | partly: a score |
| Predicts above anything seen in training? | **yes** | no | no | no | n/a |
| Needs scaled features? | yes (for Ridge) | no | no | no | no |
| Risk of memorizing | low | **very high** | low | medium (needs tuning) | low |
| Speed on our data | instant | instant | ~2 s | <1 s | fast |

## The same data, every model

7-day horizon, all 8 categories, trained up to Dec 2018 and graded on 2019 (WAPE, lower is better). Script: the "try it yourself" block in ml-fundamentals.md, with each model swapped in.

| Model | WAPE on training data | WAPE on 2019 (never seen) |
|---|---|---|
| Baseline `ma7` (no learning) | — | 0.230 |
| Linear regression | 0.201 | 0.223 |
| Ridge (alpha 1000) | 0.202 | 0.227 |
| Decision tree, depth 4 | 0.213 | 0.243 |
| Decision tree, no limit | **0.000** | **0.305** |
| Random forest, 300 trees | 0.144 | 0.218 |
| Gradient boosting | 0.157 | 0.216 |

How to read it:
- **Memorizing, measured:** the unlimited tree is perfect on training data and the worst on 2019. The gap between the two columns is what overfitting looks like.
- **Forests and boosting fit the training data much more closely** (0.14–0.16) but gain only a little on 2019. Most of that extra fit was noise.
- **The differences on 2019 are small** (0.216 to 0.227).
- **Why the project still uses Ridge**, even though boosting looks best in this table:
  - **Never choose on test.** This table uses 2019 to compare; the project chose on validation (second half of 2018), as it should.
  - **Different scoring:** the project uses per-category (macro) WAPE and covers 3 horizons.
  - **Simplicity breaks ties:** Ridge is instant, explainable, and extrapolates.

  Trying boosting properly, chosen on validation, is listed in phase 11.

## How to choose a model (the method this project follows)

1. Start with a **baseline**. Every model must beat it.
2. Try a **simple, explainable model** (Ridge).
3. Try **more flexible models** (forest, boosting).
4. Tune and choose **on validation only**.
5. If two are close, keep the **simpler** one.
6. Grade the chosen one **once** on the test period, and report where it loses.
