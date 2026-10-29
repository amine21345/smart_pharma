import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { pharmacies, pharmacyMembers } from '../db/schema.js';

export type Pharmacy = typeof pharmacies.$inferSelect;
export type NewPharmacy = typeof pharmacies.$inferInsert;
export type NewMember = typeof pharmacyMembers.$inferInsert;
export type Role = NewMember['role'];
export type PharmacyChanges = Partial<
  Pick<
    NewPharmacy,
    | 'name'
    | 'address'
    | 'expiryWarningDays'
    | 'currency'
    | 'timezone'
    | 'taxId'
    | 'receiptFooter'
    | 'paymentMethods'
    | 'maxStaffDiscountPercent'
  >
>;

@Injectable()
export class PharmaciesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(data: NewPharmacy, tx: Executor = this.db): Promise<Pharmacy> {
    const [pharmacy] = await tx.insert(pharmacies).values(data).returning();
    return pharmacy;
  }

  findById(id: string, tx: Executor = this.db) {
    return tx.query.pharmacies.findFirst({ where: eq(pharmacies.id, id) });
  }

  async update(
    id: string,
    data: PharmacyChanges,
    tx: Executor = this.db,
  ): Promise<Pharmacy | undefined> {
    const [pharmacy] = await tx
      .update(pharmacies)
      .set(data)
      .where(eq(pharmacies.id, id))
      .returning();
    return pharmacy;
  }

  async addMember(data: NewMember, tx: Executor = this.db): Promise<void> {
    await tx.insert(pharmacyMembers).values(data);
  }

  findMembership(pharmacyId: string, userId: string, tx: Executor = this.db) {
    return tx.query.pharmacyMembers.findFirst({
      where: and(
        eq(pharmacyMembers.pharmacyId, pharmacyId),
        eq(pharmacyMembers.userId, userId),
      ),
    });
  }

  listForUser(userId: string, tx: Executor = this.db) {
    return tx
      .select({ pharmacy: pharmacies, role: pharmacyMembers.role })
      .from(pharmacyMembers)
      .innerJoin(pharmacies, eq(pharmacies.id, pharmacyMembers.pharmacyId))
      .where(eq(pharmacyMembers.userId, userId))
      .orderBy(pharmacies.name);
  }
}
