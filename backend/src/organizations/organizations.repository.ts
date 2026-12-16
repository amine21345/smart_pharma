import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { forecasts, medicines, organizationMembers, organizations, pharmacies, purchaseOrderItems, purchaseOrders, users } from '../db/schema.js';

export type Organization = typeof organizations.$inferSelect;
export type OrgRole = (typeof organizationMembers.$inferInsert)['role'];

@Injectable()
export class OrganizationsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(data: typeof organizations.$inferInsert, tx: Executor = this.db): Promise<Organization> {
    const [row] = await tx.insert(organizations).values(data).returning();
    return row;
  }

  find(id: string, tx: Executor = this.db) {
    return tx.query.organizations.findFirst({ where: eq(organizations.id, id) });
  }

  /** The user's organizations with their org role and how many pharmacies each has. */
  listForUser(userId: string, tx: Executor = this.db) {
    return tx
      .select({
        id: organizations.id,
        name: organizations.name,
        role: organizationMembers.role,
        pharmacies: sql<number>`(select count(*) from ${pharmacies} where ${pharmacies.organizationId} = ${organizations.id})`.mapWith(Number),
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
      .where(eq(organizationMembers.userId, userId))
      .orderBy(asc(organizations.name));
  }

  async addMember(data: typeof organizationMembers.$inferInsert, tx: Executor = this.db) {
    await tx.insert(organizationMembers).values(data);
  }

  async findMembership(organizationId: string, userId: string, tx: Executor = this.db) {
    const [row] = await tx
      .select()
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, userId)));
    return row;
  }

  members(organizationId: string, tx: Executor = this.db) {
    return tx
      .select({ userId: users.id, email: users.email, fullName: users.fullName, role: organizationMembers.role, since: organizationMembers.createdAt })
      .from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(eq(organizationMembers.organizationId, organizationId))
      .orderBy(asc(users.fullName));
  }

  /** Every member row, locked: serialises removals so the last org_admin can't vanish. */
  lockMembers(organizationId: string, tx: Executor) {
    return tx.select().from(organizationMembers).where(eq(organizationMembers.organizationId, organizationId)).for('update');
  }

  async removeMember(organizationId: string, userId: string, tx: Executor) {
    await tx
      .delete(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, userId)));
  }

  pharmacies(organizationId: string, tx: Executor = this.db) {
    return tx
      .select({ id: pharmacies.id, name: pharmacies.name, address: pharmacies.address, currency: pharmacies.currency })
      .from(pharmacies)
      .where(eq(pharmacies.organizationId, organizationId))
      .orderBy(asc(pharmacies.name));
  }

  /** Attach a pharmacy that is in no organization yet; undefined if it already is in one. */
  async attach(pharmacyId: string, organizationId: string, tx: Executor = this.db) {
    const [row] = await tx
      .update(pharmacies)
      .set({ organizationId })
      .where(and(eq(pharmacies.id, pharmacyId), isNull(pharmacies.organizationId)))
      .returning({ id: pharmacies.id, name: pharmacies.name });
    return row;
  }

  /** Lines of the org's draft/sent group orders that this pharmacy leads or that deliver to it. */
  async countOpenGroupLines(organizationId: string, pharmacyId: string, tx: Executor = this.db) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(purchaseOrderItems)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId))
      .innerJoin(medicines, eq(medicines.id, purchaseOrderItems.medicineId))
      .where(
        and(
          eq(purchaseOrders.organizationId, organizationId),
          inArray(purchaseOrders.status, ['draft', 'sent']),
          or(eq(medicines.pharmacyId, pharmacyId), eq(purchaseOrders.pharmacyId, pharmacyId)),
        ),
      );
    return row.n;
  }

  async detach(pharmacyId: string, organizationId: string, tx: Executor = this.db) {
    const [row] = await tx
      .update(pharmacies)
      .set({ organizationId: null })
      .where(and(eq(pharmacies.id, pharmacyId), eq(pharmacies.organizationId, organizationId)))
      .returning({ id: pharmacies.id, name: pharmacies.name });
    return row;
  }

  /** Rows of each live medicine's most recent forecast, across the given pharmacies. */
  latestForecasts(pharmacyIds: string[], tx: Executor = this.db) {
    return tx
      .select({
        pharmacyId: medicines.pharmacyId,
        medicineId: medicines.id,
        name: medicines.name,
        gtin: medicines.gtin,
        horizonDays: forecasts.horizonDays,
        predictedUnits: forecasts.predictedUnits,
        generatedAt: forecasts.generatedAt,
      })
      .from(forecasts)
      .innerJoin(medicines, eq(medicines.id, forecasts.medicineId))
      .where(
        and(
          inArray(medicines.pharmacyId, pharmacyIds),
          isNull(medicines.deletedAt),
          sql`${forecasts.generatedAt} = (select max(f2.generated_at) from ${forecasts} f2 where f2.medicine_id = ${forecasts.medicineId})`,
        ),
      );
  }
}
