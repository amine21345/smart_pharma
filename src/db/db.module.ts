import { Controller, Get, Global, Inject, Injectable, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Public } from '../auth/auth.guard.js';
import * as schema from './schema.js';

export const DB = Symbol('DB');
export type Db = NodePgDatabase<typeof schema>;
/** The `tx` handed to `db.transaction(async (tx) => ...)`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** What a repository method runs on: the pool by default, or a service's transaction. */
export type Executor = Db | Tx;

/**
 * Lets services group repository calls into one transaction without touching the DB.
 * Pass `outer` to join a transaction a calling service already opened.
 */
@Injectable()
export class Transactions {
  constructor(@Inject(DB) private readonly db: Db) {}

  run<T>(fn: (tx: Tx) => Promise<T>, outer?: Tx): Promise<T> {
    return outer ? fn(outer) : this.db.transaction(fn);
  }
}

/** Postgres unique_violation (23505), also when Drizzle wraps the driver error. */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
}

/** Postgres foreign_key_violation (23503), e.g. deleting a row another table still points at. */
export function isForeignKeyViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23503' || e?.cause?.code === '23503';
}

// The one exception to "only repositories touch the DB": a liveness ping has no domain logic.
@Public()
@Controller('health')
class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async check() {
    await this.db.execute(sql`select 1`);
    return { status: 'ok', db: 'up' };
  }
}

// Repositories inject DB; services inject Transactions. See AGENTS.md "Architecture".
@Global()
@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: DB,
      useFactory: (): Db =>
        drizzle({ connection: process.env.DATABASE_URL!, schema, casing: 'snake_case' }),
    },
    Transactions,
  ],
  exports: [DB, Transactions],
})
export class DbModule {}
