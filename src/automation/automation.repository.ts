import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { alertReads, jobRuns, pharmacies } from '../db/schema.js';

export type NewJobRun = typeof jobRuns.$inferInsert;

@Injectable()
export class AutomationRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async pharmacyIds(tx: Executor = this.db) {
    return (await tx.select({ id: pharmacies.id }).from(pharmacies)).map((r) => r.id);
  }

  async insertRun(data: NewJobRun, tx: Executor = this.db) {
    const [row] = await tx.insert(jobRuns).values(data).returning();
    return row;
  }

  listRuns(pharmacyId: string, limit: number, tx: Executor = this.db) {
    return tx
      .select()
      .from(jobRuns)
      .where(eq(jobRuns.pharmacyId, pharmacyId))
      .orderBy(desc(jobRuns.startedAt))
      .limit(limit);
  }

  async seenKeys(pharmacyId: string, userId: string, tx: Executor = this.db) {
    const [row] = await tx
      .select({ keys: alertReads.seenKeys })
      .from(alertReads)
      .where(and(eq(alertReads.pharmacyId, pharmacyId), eq(alertReads.userId, userId)));
    return row?.keys ?? [];
  }

  async markSeen(pharmacyId: string, userId: string, seenKeys: string[], tx: Executor = this.db) {
    await tx
      .insert(alertReads)
      .values({ pharmacyId, userId, seenKeys })
      .onConflictDoUpdate({
        target: [alertReads.pharmacyId, alertReads.userId],
        set: { seenKeys, seenAt: new Date() },
      });
  }
}
