# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

NestJS 12 API for SmartPharma, a pharmacy inventory app with demand forecasting. It is one of three separate repos:
- `../frontend`: Next.js, calls this API (port 3000)
- `../ml-service`: Python forecasting service, port 8000. **Only this backend calls it**; it has no DB access, so the backend sends it sales history.

Phase plans (what to build next, schema decisions) live in `../plans/`. Read the relevant `phase-XX-*.md` before starting a feature.

## Commands (pnpm)

```bash
docker compose up -d db        # Postgres 17 on localhost:5433 (5432 is taken by a native Windows Postgres)
pnpm start:dev                 # API on :3001, watch mode. Watch does NOT reload .env: restart after editing it
pnpm build                     # nest build with SWC -> dist/. Fast, but does NOT type-check
pnpm exec tsc --noEmit         # type-check: run this after changes, since build/start:dev won't catch type errors
pnpm lint                      # oxlint --type-aware (no-floating-promises is an error)
pnpm format                    # prettier: single quotes, trailing commas

pnpm test                                    # unit tests: src/**/*.spec.ts (Vitest, globals on)
pnpm test src/users/users.service.spec.ts    # one file
pnpm test -t "joins the caller"              # by test name
pnpm test:e2e                                # test/**/*.e2e-spec.ts: hits the real DB from .env, so `docker compose up -d db` first

pnpm db:generate --name <change>   # schema.ts -> new SQL migration in drizzle/
pnpm db:migrate                    # apply migrations to DATABASE_URL
pnpm db:studio                     # browse data
```

`docker compose up --build` runs the db + API together (inside Docker the API reaches the DB at `db:5432`).

## Things that span several files

- **ESM:** `"type": "module"` with `nodenext` resolution. Relative imports must end in `.js` (`'./users.service.js'`), even from `.ts` files.
- **Env:** loaded with `--env-file .env` (no `@nestjs/config`). Keys are listed in `.env.example`: `PORT`, `DATABASE_URL`, `FRONTEND_URL` (CORS origin), `JWT_SECRET` (required; the app refuses to start without it), `OBSERVE_*`. Use `process.env.X` directly.
- **HTTP setup** (`/api` prefix, global `ValidationPipe`, CORS) lives in `src/app.setup.ts`, shared by `main.ts` and the e2e tests. Change it there, not in `main.ts`.
- **Auth:** `JwtAuthGuard` is global, so every route needs a JWT unless it has `@Public()`. Get the caller with `@CurrentUser()` (`src/auth/auth.guard.ts`). Pharmacy-scoped routes (`/api/pharmacies/:pharmacyId/...`) use `PharmacyAccessGuard` + `@Roles(...)` from `src/pharmacies/pharmacy-access.guard.ts`; a feature module needs to import `PharmaciesModule` to use it.
- **Database:** `src/db/schema.ts` is the single source for tables. `drizzle.config.ts` and `DbModule` both use `casing: 'snake_case'`, so camelCase TS fields map to snake_case columns automatically; don't name columns by hand. Schema change workflow: edit `schema.ts` → `pnpm db:generate` → read the SQL → `pnpm db:migrate` → commit `drizzle/`. Never edit an applied migration.
- **Quantities are `numeric(10,2)` with `mode: 'number'`** (the `quantity()` helper in `schema.ts`). The Kaggle sales history and partial-pack sales are fractional; don't change them back to integers.
- **Stock lives on `batches`, never on `medicines`.** Every change to `batches.quantity` must insert a `stock_movements` row in the same transaction.
- **`sales.source`:** `'import'` rows are CSV history used for forecasting and must never reduce batch stock. Only `'app'` sales do.
- **Access control:** every pharmacy-owned resource is reached through `pharmacies → pharmacy_members(role)`. Check membership via `PharmaciesService.getRole()`.
- **`ObserveModule`** (in `app.module.ts`) wraps the app for tracing. `main.ts` passes `ObserveInstrument` to `NestFactory.create`; keep that when editing bootstrap.
