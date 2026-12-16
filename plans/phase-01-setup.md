# Phase 1: Setup (week 1)

**Goal:** all three services run locally and talk to each other.

## Already done
- [x] `frontend/` scaffolded (Next.js 16, Tailwind 4, pnpm)
- [x] `backend/` scaffolded (NestJS 12, ESM, Vitest, pnpm)
- [x] `ml-service/` scaffolded (uv, FastAPI, pandas, scikit-learn, pytest, Jupyter) with `/health`, MAE/WAPE metrics and a baseline forecast
- [x] `Dockerfile` + `.dockerignore` in each repo
- [x] `backend/docker-compose.yml` with Postgres 17
- [x] Next.js `output: "standalone"` for a small Docker image

## To do

### Git
- [x] `ml-service/` has no git repo yet: `cd ml-service && git init`
- [ ] Create 3 remote repos (frontend, backend, ml-service) and push each (the user's call: needs their GitHub account)

### Database (backend)
- [x] Drizzle installed: `drizzle.config.ts` (snake_case columns), `src/db/schema.ts`, `src/db/db.module.ts` (global DB provider), `db:*` scripts
- [x] `DATABASE_URL` and `FRONTEND_URL` in `backend/.env`
- [x] Postgres on host port **5433** (`127.0.0.1` only). 5432 is taken by a Postgres installed directly on Windows.
- [x] `docker compose up -d db && pnpm db:migrate` applied `drizzle/0000_init.sql`
- [x] Commit the `drizzle/` migrations folder. Never edit an applied migration; generate a new one with `pnpm db:generate`.

Workflow for every schema change: edit `schema.ts` → `pnpm db:generate` → review the SQL → `pnpm db:migrate`.

### Frontend ↔ backend
- [x] CORS enabled in `main.ts` for `FRONTEND_URL`
- [x] Backend: `app.setGlobalPrefix('api')` (in `src/app.setup.ts`)
- [x] Frontend API URL: replaced by server-side `API_URL` (default `http://localhost:3001/api`, read at runtime). No `NEXT_PUBLIC_` var: the browser never calls the API.
- [x] One test page in the frontend that fetches the backend and shows the result (superseded: every `(app)` page does)

### Each repo's README
- [x] How to install, run, test, and run in Docker

## Done when
- `docker compose up -d db && pnpm start:dev` starts the backend connected to Postgres
- The frontend page shows data from the backend
- `uv run uvicorn ml_service.main:app --reload` → `GET /health` returns `{"status":"ok"}`
- `docker build .` works in each repo
