# SmartPharma report

A pharmacy inventory app (stock per batch, point of sale, counts, reports) with demand forecasting that is measured against simple baselines. Diagrams are Mermaid and render on GitHub.

| Page | What's in it |
|---|---|
| [architecture.md](architecture.md) | The 3 repos + PostgreSQL, ports, who calls whom, auth and pharmacy scoping |
| [database.md](database.md) | ER diagrams for all 21 tables in `backend/src/db/schema.ts`, keys, constraints |
| [ml.md](ml.md) | Dataset and its limits, time split, features, baselines vs models (re-run 2026-12-15), prediction intervals, what didn't work, anomaly detection |
| [safety.md](safety.md) | Staff review every suggestion; forecasts aren't medical decisions; anomalies are prompts, not proof |
| [demo-script.md](demo-script.md) | 10-minute live demo, step by step and account by account, plus the backup video checklist |
| [img/](img/) | Charts exported from `ml-service/notebooks/01-exploration.ipynb` and `02-models.ipynb` |

## Headline result

Macro WAPE on 2019 (never seen in training or model choice). Lower is better.

| Horizon | Best baseline | Ridge (chosen) |
|---:|---:|---:|
| 7 days | 0.297 (`ma7`) | **0.265** |
| 14 days | 0.274 (`ma7`) | **0.237** |
| 30 days | 0.233 (`last_year`) | **0.218** |

Reproduce: `cd ml-service && uv run python -m ml_service.train`.

## Sources

- Plans and decisions: [`plans/`](../plans/README.md)
- ML details: `ml-service/README.md`, `ml-service/notebooks/02-models.md`, `ml-service/docs/`
- Datasets: [Pharma Sales Data (Kaggle)](https://www.kaggle.com/datasets/milanzdravkovic/pharma-sales-data); "Retail sales dataset of a pharmacy in Indonesia", Gustriansyah, Mendeley Data, doi:10.17632/2ym7v78wtd.1, CC BY 4.0

Backup video: not recorded yet (see the checklist in [demo-script.md](demo-script.md)).
