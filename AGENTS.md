# AGENTS.md

## Architecture: controller → service → repository

Each feature is one folder in `src/` (`users/`, `pharmacies/`, `medicines/`, ...) with up to four files:

| File | Does | May import |
|------|------|------------|
| `x.controller.ts` | HTTP only: routes, DTO validation, guards, calls **one service** | its own service |
| `x.service.ts` | Business rules, permission checks, HTTP exceptions (`NotFoundException`, `ConflictException`), transactions | repositories of **its own module**, other modules' **services**, `Transactions` |
| `x.repository.ts` | Drizzle queries only. No business rules, no HTTP exceptions. | `DB`, `schema` |
| `x.module.ts` | Wires them up; **exports the service only** | |

Rules:
- Only repositories inject `DB`. The one exception is the `/health` DB ping in `src/db/db.module.ts`.
- A module never imports another module's repository. Cross-feature calls go service → service.
- Every repository method takes `tx: Executor = this.db` as its last parameter, so it runs inside a caller's transaction when given one.
- Services open transactions with `transactions.run(async (tx) => ...)` and pass `tx` to each repository call. A service method that may be part of a bigger transaction takes an optional `tx?: Tx` and passes it as `run(fn, tx)`, which joins it instead of opening a new one.
- Repositories return rows (`typeof table.$inferSelect`). Services decide what leaves the API, e.g. `UsersService` strips `passwordHash`.
- Rely on DB constraints for uniqueness and catch them with `isUniqueViolation(err)`; don't check first and then insert (race).
- Unit-test services with plain fake repositories (`new XService(fakeRepo as unknown as XRepository)`), as in `src/pharmacies/pharmacies.service.spec.ts`.

Reference implementation: `src/users/` and `src/pharmacies/`.

## Production data: NestJS Observe

This app reports its traces, errors, logs and metrics to [NestJS Observe](https://observe.nestjs.com) through `ObserveModule` in `src/app.module.ts`. Its key pair comes from `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in `.env`, which `npx @nestjs/observe link` writes.

When a task depends on how the app behaves in production - an error users hit, a slow endpoint, a failing job, whether a release made things worse - work from that data, not from the code alone:

- The Observe MCP server answers those questions directly: errors with their traces and logs, slow operations, jobs, and what a release changed (`find_regressions`, `diff_release`). It is included on the Pro plan and above. In Claude Code: `claude mcp add observe --transport http https://observe-api.nestjs.com/mcp`, and the client opens a browser to approve. Other clients: https://www.observe.nestjs.com/documentation/mcp
- Without it, the user can open the request or error in the Observe dashboard and click **Copy agent prompt**, which hands over that page's trace, stack and logs as text.
