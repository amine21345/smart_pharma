# Machine learning fundamentals (with SmartPharma as the example)

For a Python developer who hasn't done ML. Every example comes from this repo. Next read: [model-types.md](model-types.md).

## 1. What ML actually is

A forecast written as a normal Python rule:

```python
def forecast_next_7_days(daily_sales):
    return mean(daily_sales[-7:]) * 7      # "sell at the same pace as last week"
```

That is our **baseline** (`ma7`). A human chose the formula.

**ML is the same thing, except the computer chooses the numbers in the formula by looking at past examples.** Instead of deciding "use only last week", the model learns something like:

```
forecast = 0.06 × last_week + 0.044 × last_month + 0.034 × same_week_last_year − 0.048 × season + …
```

Those weights are what **training** finds: the numbers that would have made the best predictions in the past.

## 2. The vocabulary

| Word | Meaning | In this project |
|---|---|---|
| **Example (row)** | One past situation | One category on one day `t` |
| **Features (X)** | Inputs known at that moment | 9 numbers: yesterday's sales, mean of the last 7 / 28 days, spread over 28 days, share of zero days, same window last year, how seasonal that window is, time of year (`features.py`) |
| **Target (y)** | The answer to predict | Units sold in the **next** 7 / 14 / 30 days |
| **Training (`fit`)** | Finding the weights from examples | `model.fit(X_train, y_train)` |
| **Prediction (`predict`)** | Using the weights on new inputs | `model.predict(X_today)` |

Whatever the model, the code is always:

```python
model.fit(X_train, y_train)     # learn from the past
pred = model.predict(X_new)     # apply to a new situation
```

## 3. Our model: Ridge (linear regression)

**Linear regression** is the weighted sum above: the simplest ML model, and you can read and explain its weights.

**Ridge** adds one rule: "keep the weights small unless the data really insists". The strength of that rule is `alpha` (we use 1000). Without it, a model can pick extreme weights that fit the past by coincidence, which leads to the most important idea in ML. Details: [model-types.md](model-types.md#2-ridge-regression).

**Why every feature is divided by `scale`** (the medicine's average daily sales over the last 91 days): it puts a medicine selling 3 a day and one selling 300 a day on the same footing, so one model learns from all of them. The prediction is multiplied back by `scale × h` to get units.

## 4. The #1 danger: memorizing instead of learning (overfitting)

A student who memorizes last year's exam answers gets 100 % on last year's exam and fails the new one. A model can do the same: fit the past perfectly and fail on the future. On our data, a decision tree with no limits has **0 % error on the training years and 30.5 % on 2019**, worse than the simple rule (see [model-types.md](model-types.md#the-same-data-every-model)).

**The only defense: grade the model on data it has never seen.**

| Part | Dates | Used for |
|---|---|---|
| **Train** | windows ending up to 2018-06-30 | `fit`: learning the weights |
| **Validation** | second half of 2018 | Choosing between options (`alpha`, Ridge vs Random Forest) |
| **Test** | 2019 | **The final grade, used once** |

Two rules for time series, both followed here:
- **Split by time, never randomly.** In real life the future is predicted from the past, so the test must come after the training data. A random split would let the model see the future.
- **No leakage.** A feature must never use information from after day `t`. `tests/test_features.py` proves it: changing future sales doesn't change today's features.

## 5. Measuring: MAE, WAPE and the baseline

- **MAE** (mean absolute error): "on average we're off by 12 units".
- **WAPE** = total absolute error ÷ total sales. 0.23 means "off by 23 % of what was sold". Lower is better, and it compares medicines of different sizes fairly.
- **Macro WAPE** (what `train.py` reports) = the average of each category's WAPE, so a small medicine counts as much as a big one.

**The baseline is the benchmark.** If a model can't beat "same pace as last week", it's useless, however fancy. That's why results are always shown next to the baselines `ma7` and `last_year`.

## 6. A lesson from running it

| Experiment (7-day horizon, test = 2019) | Model WAPE | Baseline WAPE | Result |
|---|---|---|---|
| Ridge trained on **1** category (N02BE) | 0.185 | 0.179 | the model loses |
| Ridge trained on **all 8** categories | 0.227 | 0.230 | the model wins, slightly |

1. **More examples help.** One category gives too few rows; all 8 together give 10,912. That's what dividing by `scale` makes possible.
2. **Wins are small and must be measured honestly.** This quick script is simplified (one split, overall WAPE). `train.py` tunes on validation, averages per category and covers 3 horizons; that's where "Ridge is 6–14 % better than the best baseline" comes from. N02BE is a known weak spot, written up in phase 7.

## 7. Parameters vs hyperparameters
- **Parameters:** what `fit` learns (Ridge's weights, a tree's split points).
- **Hyperparameters:** settings chosen before training (`alpha`, number of trees, tree depth). Chosen by trying several values and keeping the best **on validation, never on test**. `GRID` in `train.py` does this. Choosing on test would be grading yourself with the answer sheet.

## 8. The whole pipeline

```
Kaggle CSV → features (9 numbers per day) → split by time → fit Ridge and Random Forest
  → pick the best on validation → score ONCE on 2019 → refit on all data → save model-h7.joblib
  → FastAPI loads it → backend sends a medicine's daily sales → forecast saved
  → replenishment: target = lead-time demand + safety stock → suggested order
```

ML is only the middle. The reorder suggestion (phase 9) is plain arithmetic on top of the forecast.

## 9. Try it yourself

Save as `learn.py` in `ml-service/` and run `uv run python learn.py`:

```python
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ml_service.data import CATEGORIES, load_daily, to_series
from ml_service.features import FEATURES, build_rows
from ml_service.metrics import wape

df = load_daily()
rows = pd.concat([build_rows(to_series(df, c), h=7).dropna().assign(category=c) for c in CATEGORIES])

train = rows[rows.index <= "2018-12-24"]   # 7-day targets end by 31 Dec 2018: no peeking into 2019
test = rows[rows.index >= "2018-12-31"]    # 2019, never seen during training

model = make_pipeline(StandardScaler(), Ridge(alpha=1000)).fit(train[FEATURES], train["y"])
pred = model.predict(test[FEATURES]) * test["scale"] * 7      # model output -> units
baseline = test["mean_7"] * test["scale"] * 7                  # "same pace as last week"

print("weights:", dict(zip(FEATURES, model[-1].coef_.round(3))))
print("model WAPE:   ", round(wape(test["y_units"], pred), 3))
print("baseline WAPE:", round(wape(test["y_units"], baseline), 3))
```

Experiments that teach the most:
- **Tune a hyperparameter:** set `alpha` to 1, 100, 10000 and watch WAPE.
- **Test the features:** remove some from `FEATURES` (e.g. the last-year ones) and see which ones matter.
- **Try a longer horizon:** set `h=30`. The 7 appears three times (`h=7` and the two `* 7`); change all three. Longer horizons are where the model beats the baseline more clearly.

## 10. Explaining it to the teacher

"I predict units sold over the next 7, 14 and 30 days from 9 features computed only from past sales. I train one Ridge model on all categories, normalized by each one's recent level. I split by time, tune on validation, and score once on 2019 against two simple baselines. Ridge beats both, and I document where it doesn't: strongly seasonal, high-volume categories at 30 days."
