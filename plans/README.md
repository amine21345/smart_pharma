# SmartPharma plans

One file per phase from `SmartPharma_Roadmap_Guide.pdf`. Work through them in order: the inventory and sales data must be reliable before the ML forecasts mean anything.

| # | Phase | Weeks | Repo(s) | Done when |
|---|-------|-------|---------|-----------|
| 1 | [Setup](phase-01-setup.md) | 1 | all | Frontend calls backend, backend talks to Postgres, ML service runs |
| 2 | [Database & auth](phase-02-database-auth.md) | 1–2 | backend, frontend | Users only see their own pharmacy's data |
| 3 | [Inventory](phase-03-inventory.md) | 2–4 | backend, frontend | Stock counts and batch history are correct |
| 4 | [Sales history](phase-04-sales.md) | 4–5 | backend, frontend | Sales have reliable dates and quantities; CSV import works |
| 5 | [Dashboard rules](phase-05-dashboard.md) | 5–6 | backend, frontend | Low-stock and expiry alerts work |
| 6 | [Python & data](phase-06-python-data.md) | 6–7 | ml-service | You can load and plot the Kaggle sales over time |
| 7 | [Train & evaluate](phase-07-train-evaluate.md) | 7–9 | ml-service | Model tested on later dates and compared with the baseline |
| 8 | [Integrate ML](phase-08-integrate-ml.md) | 9–10 | all | User sees a saved forecast on a medicine page |
| 9 | [Replenishment](phase-09-replenishment.md) | 10–11 | backend, frontend | Reorder suggestion shows its reasoning and can be reviewed |
| 10 | [Finalize](phase-10-finalize.md) | 12–14 | all | App and ML evaluation are demo-ready |

Phases 6–7 can start in parallel with phases 2–4. They only need the Kaggle CSV, not the app.

## After the course project

Phases 1–10 are the MVP: inventory, sales, one trained forecasting model, reorder suggestions, evaluation. Next, in this order:

| # | Phase | Version | Repo(s) | Done when |
|---|-------|---------|---------|-----------|
| 11 | [Forecast confidence & model insights](phase-11-model-insights.md) | V2 | ml-service, backend, frontend | Forecasts show a range and drivers; the Model page shows accuracy against the baseline |
| 12 | [Anomaly detection](phase-12-anomaly-detection.md) | V2 | all | Anomalies flagged with a reason; precision/recall reported |
| 13 | [Supplier intelligence](phase-13-supplier-intelligence.md) | V3 | backend, frontend | Suggestions use real supplier lead times, pack size and minimum order |
| 14 | [Automation](phase-14-automation.md) | V3 | backend, frontend | Nightly forecasts, barcode receive, alert notifications |
| 15 | [Multi-pharmacy organizations](phase-15-multi-pharmacy.md) | V3 | backend, frontend | Org view, stock transfers, group purchasing |
| 16 | [Pricing & catalog](phase-16-pricing-catalog.md) | Ops | backend, frontend | Every medicine has a price, tax rate, barcode, pack size; sales store what was paid |
| 17 | [Point of sale](phase-17-pos.md) | Ops | backend, frontend | Scan, split payment, numbered receipt, partial returns, till closing |
| 18 | [Stock counts & write-offs](phase-18-stock-control.md) | Ops | backend, frontend | Blind counts approved in one session, expired stock written off, recalls blocked |
| 19 | [Reports & audit trail](phase-19-reports-audit.md) | Ops | backend, frontend | Sales, margin, stock value and losses per period; every sensitive change traced |
| — | [Supply-chain platform](future-platform.md) | V4 | — | Not scheduled; needs real data and legal checks first |

V2 (11–12) adds ML depth for the academic side. Ops (16–19) completes the inventory management system around it. V3 (13–15) is wider product work. Each phase only starts once the one before it works on real or clearly labeled demo data.

**Suggested order:** 16 → 17 (a POS needs prices) → 11 → 18 → 19 → 12 → 13 → 14 → 15. For a grade-first plan, swap so 11 and 12 come right after 16.

## Stack

| Repo | Tech | Port |
|------|------|------|
| `frontend/` | Next.js 16, React 19, Tailwind 4, pnpm | 3000 |
| `backend/` | NestJS 12, Drizzle ORM, PostgreSQL 17, pnpm | 3001 |
| `ml-service/` | Python 3.14, FastAPI, pandas, scikit-learn, uv | 8000 |

Each repo has its own `Dockerfile`. `backend/docker-compose.yml` runs Postgres (and the API if you want it in Docker too).

## Dataset

[Pharma Sales Data (Kaggle)](https://www.kaggle.com/datasets/milanzdravkovic/pharma-sales-data): about 6 years (2014–2019) of sales from one pharmacy, grouped into 8 ATC drug categories, at hourly, daily, weekly and monthly level. Used for the ML work and to seed the demo pharmacy. It has no batches, expiry dates or stock levels, so any demo inventory built on it must be labeled as example data.
