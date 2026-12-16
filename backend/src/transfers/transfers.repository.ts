import { Inject, Injectable } from '@nestjs/common';
import { aliasedTable, and, asc, desc, eq, gte, isNull, or, sql } from 'drizzle-orm';
import { DB, type Db, type Executor } from '../db/db.module.js';
import { batches, batchIsUsable as usable, medicines, pharmacies, transfers } from '../db/schema.js';

export type Transfer = typeof transfers.$inferSelect;
export type TransferChanges = Partial<
  Pick<Transfer, 'status' | 'fromBatchId' | 'batchNumber' | 'expiryDate' | 'unitCost' | 'toBatchId' | 'shippedAt' | 'receivedAt' | 'cancelledAt'>
>;

const fromPharmacy = aliasedTable(pharmacies, 'from_pharmacy');
const toPharmacy = aliasedTable(pharmacies, 'to_pharmacy');
const toMedicine = aliasedTable(medicines, 'to_medicine');

@Injectable()
export class TransfersRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Transfers in and out of the pharmacy (or of the whole org), newest first, with both sides' names. */
  list(where: { pharmacyId?: string; organizationId?: string }, limit = 200, tx: Executor = this.db) {
    return tx
      .select({
        id: transfers.id,
        status: transfers.status,
        quantity: transfers.quantity,
        note: transfers.note,
        fromPharmacyId: transfers.fromPharmacyId,
        fromPharmacyName: fromPharmacy.name,
        toPharmacyId: transfers.toPharmacyId,
        toPharmacyName: toPharmacy.name,
        fromMedicineId: transfers.fromMedicineId,
        toMedicineId: transfers.toMedicineId,
        medicineName: toMedicine.name,
        batchNumber: transfers.batchNumber,
        expiryDate: transfers.expiryDate,
        createdAt: transfers.createdAt,
        shippedAt: transfers.shippedAt,
        receivedAt: transfers.receivedAt,
        cancelledAt: transfers.cancelledAt,
      })
      .from(transfers)
      .innerJoin(fromPharmacy, eq(fromPharmacy.id, transfers.fromPharmacyId))
      .innerJoin(toPharmacy, eq(toPharmacy.id, transfers.toPharmacyId))
      .innerJoin(toMedicine, eq(toMedicine.id, transfers.toMedicineId))
      .where(
        where.pharmacyId
          ? or(eq(transfers.fromPharmacyId, where.pharmacyId), eq(transfers.toPharmacyId, where.pharmacyId))
          : eq(transfers.organizationId, where.organizationId!),
      )
      .orderBy(desc(transfers.createdAt))
      .limit(limit);
  }

  async create(data: typeof transfers.$inferInsert, tx: Executor = this.db) {
    const [row] = await tx.insert(transfers).values(data).returning();
    return row;
  }

  /** SELECT ... FOR UPDATE, only when the pharmacy is on the given side(s) of the transfer. */
  async lock(id: string, pharmacyId: string, side: 'from' | 'to' | 'either', tx: Executor): Promise<Transfer | undefined> {
    const from = eq(transfers.fromPharmacyId, pharmacyId);
    const to = eq(transfers.toPharmacyId, pharmacyId);
    const [row] = await tx
      .select()
      .from(transfers)
      .where(and(eq(transfers.id, id), side === 'from' ? from : side === 'to' ? to : or(from, to)))
      .for('update');
    return row;
  }

  async update(id: string, data: TransferChanges, tx: Executor = this.db) {
    await tx.update(transfers).set(data).where(eq(transfers.id, id));
  }

  async findMedicine(pharmacyId: string, medicineId: string, tx: Executor = this.db) {
    const [row] = await tx
      .select({ id: medicines.id, name: medicines.name, gtin: medicines.gtin })
      .from(medicines)
      .where(and(eq(medicines.id, medicineId), eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)));
    return row;
  }

  /** The pharmacy's live medicines, to match one by `medicineKey`. */
  medicines(pharmacyId: string, tx: Executor = this.db) {
    return tx
      .select({ id: medicines.id, name: medicines.name, gtin: medicines.gtin })
      .from(medicines)
      .where(and(eq(medicines.pharmacyId, pharmacyId), isNull(medicines.deletedAt)));
  }

  /** Usable batches of the medicine holding at least `quantity`, earliest expiry first (or just `batchId`). */
  shippableBatches(medicineId: string, quantity: number, batchId: string | undefined, tx: Executor = this.db) {
    return tx
      .select({ id: batches.id, batchNumber: batches.batchNumber, expiryDate: batches.expiryDate, unitCost: batches.unitCost, quantity: batches.quantity })
      .from(batches)
      .where(and(eq(batches.medicineId, medicineId), gte(batches.quantity, quantity), usable, batchId ? eq(batches.id, batchId) : undefined))
      .orderBy(asc(batches.expiryDate), asc(batches.receivedAt));
  }

  /** Transfers not yet received or cancelled touching the pharmacy (it can't leave its org while there are any). */
  async countOpen(pharmacyId: string, tx: Executor = this.db) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(transfers)
      .where(
        and(
          or(eq(transfers.fromPharmacyId, pharmacyId), eq(transfers.toPharmacyId, pharmacyId)),
          sql`${transfers.status} in ('requested', 'shipped')`,
        ),
      );
    return row.n;
  }
}
