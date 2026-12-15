# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## What this is

Next.js 16 (App Router, React 19) frontend for SmartPharma, a pharmacy inventory app with demand forecasting. It is one of three separate repos:
- `../backend`: NestJS API on port 3001. This frontend only talks to the backend, never to the DB or the ML service.
- `../ml-service`: Python forecasting service, internal to the backend

Phase plans (pages to build per phase) live in `../plans/`.

## Commands (pnpm)

```bash
pnpm dev      # http://localhost:3000
pnpm build    # production build; also the type-check (no separate tsc script)
pnpm lint     # eslint (next core-web-vitals + typescript)
```

There is no test framework. `pnpm test` runs `node --test lib/gs1.test.mjs` (GS1 DataMatrix + delivery CSV parsing; Node 24 runs the `.ts` directly, so those lib files have no imports).

Env: `API_URL` (default `http://localhost:3001/api`) is read at runtime on the server; no `NEXT_PUBLIC_` vars, since the browser never calls the API. Docker: `docker run -e API_URL=http://<backend>:3001/api ...`.

To try the app: backend running (`../backend`: `docker compose up -d db && pnpm start:dev`), then `pnpm dev` and register at `/register`.

## Things to know before writing code

- **Next.js 16 differs from older versions** (see AGENTS.md): read `node_modules/next/dist/docs/` before using a Next API. `next.config.ts` enables `cacheComponents` and `partialPrefetching` (both change how data fetching and caching work) and `output: "standalone"` (needed by the Dockerfile).
- **UI = shadcn/ui, style `base-vega`, built on Base UI (`@base-ui/react`), not Radix.** Component APIs follow Base UI (e.g. `render` prop instead of Radix `asChild`). Check the component's source in `components/ui/` before using it. Add new ones with `pnpm dlx shadcn add <name>`, not by hand.
- `components/ui/*` is generated shadcn code; build app components outside it (e.g. `components/`).
- `cn()` comes from the `cn` package, re-exported in `lib/utils.ts`.
- Path alias `@/*` → repo root (`@/components/ui/button`, `@/lib/utils`).
- Charts: `recharts` through the shadcn `components/ui/chart.tsx` wrapper.
- Tailwind v4, configured in CSS (`app/globals.css`, theme tokens as CSS variables, dark mode via the `.dark` class). There is no `tailwind.config.js`. Tailwind runs through the `@tailwindcss/turbopack` loader in `next.config.ts`.
- Next 16 keeps visited pages mounted (hidden) in the DOM, so element ids must be unique: use `useId()` for form field ids, never fixed strings like `id="email"`.

## Auth and data flow

- **All backend calls are server-side** through `api()` in `lib/api.ts` (Server Components and Server Actions only, never from client components). It adds the JWT from the httpOnly `sp_session` cookie (`lib/session.ts`); a 401 redirects to `/login`. Pass `auth: false` for login/register.
- `lib/auth.ts` is the data access layer: `getMe()` (React `cache`, one `/auth/me` per request) and `getCurrentPharmacy()` (the switcher's `sp_pharmacy` cookie, always checked against the user's memberships). Pharmacy-scoped API paths are `/pharmacies/${pharmacy.id}/...`.
- Mutations are Server Actions in `app/actions.ts`, used with `useActionState` in client forms. They return `{ error, values }` on failure and `redirect()` on success (outside `try/catch`). Every action re-reads the session; never trust ids from the form without checking them against `getMe()`.
- `cacheComponents` is on: anything that reads cookies (so anything calling `api()`) must render inside `<Suspense>`, or the build fails. Pattern: the page returns `<Suspense fallback=…><AsyncPart/></Suspense>` (see `app/(app)/page.tsx`).
- `proxy.ts` only redirects requests without a session cookie to `/login`. It is not the security boundary: the backend checks the JWT and pharmacy membership on every call.
- **Colors come from the tokens in `app/globals.css`** (teal brand `--primary`, a 5-color `--chart-1…5` palette, both with dark-mode values). Charts use `var(--chart-N)`; status colors are red (act now), amber (act soon), emerald (OK). Don't reintroduce the grayscale defaults.
- **Create / update / delete always happen in a modal, never on their own page** (no `/x/new`, no `/x/[id]/edit`). Use `components/form-dialog.tsx`: `FormDialog` takes a trigger label, a Server Action returning `{ ok: true }` (closes the dialog, after `refresh()`) or `{ error, values }` (stays open, shows the error, keeps input), and the fields as a render function. Deletes are a `FormDialog` with no fields and `submitVariant="destructive"`. Examples: `components/inventory/medicine-dialogs.tsx`, `stock-dialogs.tsx`.
- Logged-in pages go in the `app/(app)/` route group, whose layout has the header (pharmacy switcher, role, sign-out). `/login` and `/register` are outside it.
