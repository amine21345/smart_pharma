# Phase 2: Database & authentication (weeks 1–2)

**Goal:** users register, log in, and can only reach data for pharmacies they belong to.

## Schema (`backend/src/db/schema.ts`)

Create the tables for phases 2–4 now. Suppliers and purchase orders wait until phase 9.

| Table | Key columns |
|-------|-------------|
| `users` | id (uuid), email (unique), password_hash, full_name, created_at |
| `pharmacies` | id, name, address, phone, created_at |
| `pharmacy_members` | pharmacy_id, user_id, role (`owner` / `pharmacist` / `staff`); primary key on (pharmacy_id, user_id) |
| `medicines` | id, pharmacy_id, name, atc_code, form, strength, barcode, min_stock, created_at |
| `batches` | id, medicine_id, batch_number, expiry_date, quantity (≥ 0), unit_cost, received_at |
| `stock_movements` | id, batch_id, type (`receive` / `sale` / `adjust` / `return` / `expire`), quantity (signed), reason, user_id, created_at |
| `sales` | id, pharmacy_id, user_id, sold_at, source (`app` / `import`) |
| `sale_items` | id, sale_id, medicine_id, batch_id, quantity |

Rules:
- Stock lives on **batches**, never on medicines. Medicine stock = sum of its batches.
- Every change to `batches.quantity` writes a `stock_movements` row **in the same transaction**.
- Use `pgEnum` for role and movement type, and a `check` constraint for `quantity >= 0`.
- Every pharmacy-owned table carries `pharmacy_id` (directly or through its parent) so access checks are simple.

- [x] All 8 tables written in `schema.ts`; first migration generated at `backend/drizzle/0000_init.sql`
- [x] `0001_kaggle_fit.sql`, based on the real dataset: quantities are `numeric(10,2)` (the Kaggle history and partial packs are fractional), plus `sales.source` (`app`/`import`), `medicines.atc_code`, and the `expire` movement type
- [x] Applied to the Docker Postgres on port 5433

## Architecture (done)
Controller → service → repository. Rules are in `backend/AGENTS.md`.
- [x] `Transactions` helper and `Executor` type in `src/db/db.module.ts`
- [x] `users/`: repository + service (email normalized, `passwordHash` never returned, duplicate email → 409)
- [x] `pharmacies/`: repository + service (`createWithOwner` in one transaction, `listForUser`, `getRole` for the access guard)
- [x] Unit tests for both services; checked against Postgres (commit, rollback, duplicate)

## Auth (backend)
- [x] `pnpm add @nestjs/jwt argon2 class-validator class-transformer`
- [x] Global `ValidationPipe({ whitelist: true })` (in `src/app.setup.ts`, shared by `main.ts` and the e2e tests, along with `setGlobalPrefix('api')` and CORS)
- [x] `auth` module:
  - `POST /api/auth/register` creates the user and their first pharmacy (role `owner`)
  - `POST /api/auth/login` returns a JWT (`sub` = user id)
  - `GET /api/auth/me` returns the user plus their pharmacies and roles
- [x] Hash passwords with argon2 and never return `password_hash`
- [x] `JwtAuthGuard` registered globally, with a `@Public()` decorator for login and register
- [x] `JWT_SECRET` read from `.env`. Never commit it.

## Pharmacy access
- [x] Pharmacy-scoped routes: `/api/pharmacies/:pharmacyId/...`
- [x] `PharmacyAccessGuard`: loads the membership for (user, pharmacyId) and returns 403 if there is none. It attaches the role to the request.
- [x] `@Roles('owner', 'pharmacist')` decorator for restricted actions (e.g. stock adjustments)
- [x] `pharmacies` module: get/update the pharmacy; owner invites a member by email and sets their role (`GET`/`PATCH /api/pharmacies/:pharmacyId`, `POST /api/pharmacies/:pharmacyId/members`). Not built yet: a `phone` column, and changing an existing member's role.

## Frontend
- [x] `/login` and `/register` pages
- [x] Store the token in an httpOnly cookie, set by Server Actions in `app/actions.ts` (not localStorage); all API calls are server-side
- [x] A small `api()` fetch helper that adds the auth header and turns a 401 into a redirect to `/login` (`lib/api.ts`), plus `proxy.ts` sending visitors without a session to `/login`
- [x] Pharmacy switcher if the user has more than one pharmacy

## Tests
- [x] e2e: user A cannot read pharmacy B's data (expect 403)
- [x] e2e: staff cannot call an owner-only route

## Done when
Two users in different pharmacies each see only their own data, and the e2e tests above pass.
