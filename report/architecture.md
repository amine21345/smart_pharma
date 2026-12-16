# Architecture

SmartPharma is three separate repositories plus one PostgreSQL database. Each repo has its own `Dockerfile`; `backend/docker-compose.yml` can run Postgres, the API and the ML service together.

```mermaid
flowchart LR
    browser["Browser"]

    subgraph fe["frontend/ (Next.js 16, React 19) :3000"]
        rsc["Server Components and Server Actions<br/>lib/api.ts adds the JWT<br/>from the httpOnly sp_session cookie"]
    end

    subgraph be["backend/ (NestJS 12, Drizzle ORM) :3001"]
        api["REST API under /api<br/>JwtAuthGuard (global)<br/>PharmacyAccessGuard + @Roles"]
    end

    subgraph ml["ml-service/ (Python 3.14, FastAPI) :8000"]
        fast["POST /forecast, GET /model<br/>GET /health (no key)"]
        art[("artifacts/<br/>model-h7/14/30.joblib<br/>metadata.json")]
    end

    db[("PostgreSQL 17<br/>host 127.0.0.1:5433<br/>(container 5432)")]

    subgraph offline["Offline (not part of a request)"]
        train["uv run python -m ml_service.train"]
        csv[("ml-service/data/<br/>Kaggle salesdaily.csv<br/>Indonesia sales.sql")]
        seed["pnpm db:seed<br/>pnpm db:seed:indonesia"]
    end

    browser -- "HTML, form posts" --> rsc
    rsc -- "HTTP + Authorization: Bearer JWT<br/>API_URL=http://localhost:3001/api" --> api
    api -- "SQL (DATABASE_URL)" --> db
    api -- "HTTP + X-API-Key: ML_API_KEY<br/>5 s timeout, ML_SERVICE_URL" --> fast
    fast -- "loaded once at startup" --> art
    csv --> train --> art
    csv --> seed --> db
```

## Who calls whom

| From | To | How | Notes |
|---|---|---|---|
| Browser | frontend `:3000` | Pages, Server Actions | The browser never calls the API directly. There are no `NEXT_PUBLIC_` variables. |
| frontend | backend `:3001/api` | `api()` in `frontend/lib/api.ts`, server-side only | Adds the JWT from the httpOnly `sp_session` cookie. A 401 redirects to `/login`. `API_URL` is read at runtime. |
| backend | PostgreSQL | Drizzle ORM, `DATABASE_URL` | Schema: `backend/src/db/schema.ts`. Migrations: `backend/drizzle/`, run with `pnpm db:migrate`. |
| backend | ml-service `:8000` | `fetch` with a 5 s timeout, header `X-API-Key: $ML_API_KEY` | The backend is the **only** caller. It sends the daily sales history in the request body, because ml-service has no database. |
| ml-service | `artifacts/` | `joblib` at startup (`ML_ARTIFACTS_DIR`) | No training per request. With no `ML_API_KEY` set, every forecast is refused with 503 (fail closed). |

### Ports

| Service | Port | Source |
|---|---|---|
| frontend | 3000 | `plans/README.md`, `frontend/CLAUDE.md` |
| backend | 3001 (prefix `/api`) | `backend/.env.example` (`PORT=3001`), `src/app.setup.ts` |
| ml-service | 8000 (only on `127.0.0.1` in compose) | `backend/docker-compose.yml` |
| PostgreSQL | host `127.0.0.1:5433` → container 5432 | `backend/docker-compose.yml` (5432 is taken by a native Windows Postgres) |

### When ml-service fails

The app keeps working. `POST /medicines/:id/forecast` always answers 200. If ml-service times out, is unreachable or answers with an error, the backend returns the last saved forecast with `stale: true` and `error: "unavailable"` (or `"not_enough_history"` on a 422). The replenishment list only reads saved forecasts and never calls ml-service (`plans/phase-08-integrate-ml.md`).

## Authentication and pharmacy scoping

`POST /api/auth/register` creates a user (password hashed with argon2) together with their first pharmacy, in which they are `owner`. `POST /api/auth/login` returns a JWT (`sub` = user id, valid 7 days, signed with `JWT_SECRET`). The frontend stores it in an httpOnly cookie set by a Server Action. `JwtAuthGuard` is registered globally, so every route needs a valid token unless it is marked `@Public()`. Everything a pharmacy owns is reached through `/api/pharmacies/:pharmacyId/...`. There, `PharmacyAccessGuard` loads the caller's `pharmacy_members` row: no membership means **403**, and otherwise the role (`owner` / `pharmacist` / `staff`) is attached to the request, where `@Roles(...)` checks it. For example, adjustments, write-offs, sending orders and approving counts are owner/pharmacist only, while voids, team management and the audit log are owner only. A resource id that exists but belongs to another pharmacy gives **404**. The frontend's `proxy.ts` and its pharmacy switcher cookie only make navigation smoother. The real security boundary is the backend check on every call. e2e tests cover "user A cannot read pharmacy B" and "staff cannot call an owner-only route" (`plans/phase-02-database-auth.md`).
