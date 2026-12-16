# SmartPharma backend

NestJS 12 API (Drizzle ORM, PostgreSQL 17). Serves `/api/*` to the frontend and is the only caller of `../ml-service`.

## Install and run

```bash
pnpm install
cp .env.example .env            # set JWT_SECRET (and ML_API_KEY if ml-service runs)
docker compose up -d db         # Postgres 17 on 127.0.0.1:5433
pnpm db:migrate                 # apply drizzle/ migrations
pnpm start:dev                  # http://localhost:3001/api/health
```

## Test

```bash
pnpm test                       # unit tests (Vitest)
pnpm test:e2e                   # e2e against the DB in .env (db must be up)
pnpm exec tsc --noEmit && pnpm lint
```

## Run locally (whole stack)

Order: db → migrate → ml-service → api → frontend. One-time prep: `.env` here (from `.env.example`: `JWT_SECRET`, `ML_API_KEY`, `SEED_OWNER_EMAIL`), `../ml-service/.env` with the same `ML_API_KEY`, the Kaggle CSVs in `../ml-service/data/`, and trained models (`cd ../ml-service && uv sync && uv run python -m ml_service.train`).

**Option A, Docker for db + ml + api:**

```bash
docker compose up -d --build    # db -> api (runs migrations, then starts) + ml (mounts ../ml-service/artifacts)
cd ../frontend && pnpm install && pnpm dev      # http://localhost:3000
```

The api image runs `node dist/db/migrate.js && node dist/main.js`, so migrations apply on every start (idempotent, same journal as `pnpm db:migrate`). Stop a local `pnpm start:dev` / `uvicorn` first (ports 3001 / 8000).

**Option B, everything from source:**

```bash
docker compose up -d db                                             # 1. Postgres on 127.0.0.1:5433
pnpm install && pnpm db:migrate                                     # 2. migrations
cd ../ml-service && uv run uvicorn ml_service.main:app --port 8000 --env-file .env   # 3. ml (own terminal)
cd ../backend && pnpm start:dev                                     # 4. api :3001 (own terminal)
cd ../frontend && pnpm install && pnpm dev                          # 5. frontend :3000
```

Checks: `http://localhost:3001/api/health` → `{"status":"ok","db":"up"}`, `http://localhost:8000/health` → loaded model versions. Then seed the demo data below and sign in.

**Mail (optional): Mailpit as a local inbox** for the daily digest and emailed receipts. Nothing reaches a real address.

```bash
docker compose up -d mailpit       # SMTP on 127.0.0.1:1025, inbox at http://127.0.0.1:8025
# .env: SMTP_URL=smtp://127.0.0.1:1025   (then restart pnpm start:dev: watch doesn't reload .env)
```

Option A's api container already points at `smtp://mailpit:1025`. Without `SMTP_URL`, mail goes to nodemailer's `jsonTransport`: the API logs the subject and sends nothing. To see a digest: Dashboard → "Email digest" → tick "Send me the daily digest", then "Run now" on the Nightly jobs card (owner), or wait for 02:00. Only members who opted in get one, and only on days with a critical alert or a reorder suggestion waiting.

## Demo data

Rebuilds only the pharmacy named "Demo Pharmacy (example data)" (the UI shows an "Example data" badge for it): the 8 Kaggle ATC categories as medicines, the Kaggle daily sales as imported history shifted to end yesterday, and generated batches/expiry dates (one medicine each expired, expiring soon, below minimum, out of stock).

1. Register the owner account in the app (`/register`), e.g. with your own email.
2. In `.env`: `SEED_OWNER_EMAIL=<that email>`; `../ml-service/data/salesdaily.csv` must exist (see the ml-service README).
3. Run, with a password for the two extra demo accounts:

```bash
# bash
SEED_PASSWORD=demo-pass-2026 pnpm db:seed
# PowerShell
$env:SEED_PASSWORD='demo-pass-2026'; pnpm db:seed
```

| Account | Role | Password |
|---------|------|----------|
| `SEED_OWNER_EMAIL` | owner | the one you registered with |
| `owner@demo.local` | owner of both demo locations, org admin of "Demo Group" | `SEED_PASSWORD` |
| `pharmacist@demo.local` | pharmacist (both locations) | `SEED_PASSWORD` |
| `staff@demo.local` | staff (Demo Pharmacy) | `SEED_PASSWORD` |
| `orgviewer@demo.local` | org viewer (+ staff at Demo Branch) | `SEED_PASSWORD` |

The seed does not call ml-service; forecasts are made later from each medicine's page (the app keeps working when ml-service is down; the forecast card just reports it). `pnpm db:seed:indonesia` adds a second, larger demo pharmacy (needs `../ml-service/data/indonesia/sales.sql` and a running ml-service, ~2.5 min).

## Observability

Traces, errors and logs go to [NestJS Observe](https://observe.nestjs.com) when `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` are set (`npx @nestjs/observe link` writes them to `.env`).
