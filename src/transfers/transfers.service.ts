import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Transactions, type Tx } from '../db/db.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { type Transfer, TransfersRepository } from './transfers.repository.js';

/**
 * The same medicine in another pharmacy: same GTIN, or same name (case-insensitive) when it has no GTIN.
 * Replenishment and the org dashboard use the same rule.
 */
export const medicineKey = (m: { gtin: string | null; name: string }) => m.gtin ?? m.name.trim().toLowerCase();

/**
 * Stock moved between two pharmacies of one organization (plans/phase-15-multi-pharmacy.md):
 * requested (by the receiving pharmacy) -> shipped (`transfer` -qty out of one batch of the sender)
 * -> received (`transfer` +qty into the receiver's batch with the same number and expiry). Each step is one
 * transaction with its movement and an audit entry in both pharmacies. A requested transfer can be cancelled.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly transfers: TransfersRepository,
    private readonly inventory: InventoryService,
    private readonly pharmacies: PharmaciesService,
    private readonly transactions: Transactions,
    private readonly audit: AuditService,
  ) {}

  list(pharmacyId: string) {
    return this.transfers.list({ pharmacyId });
  }

  listForOrganization(organizationId: string, limit = 50) {
    return this.transfers.list({ organizationId }, limit);
  }

  countOpen(pharmacyId: string) {
    return this.transfers.countOpen(pharmacyId);
  }

  /** The receiving pharmacy asks a sibling for `quantity` of one of its medicines. */
  async request(
    pharmacyId: string,
    data: { fromPharmacyId: string; medicineId: string; quantity: number; note?: string },
    userId: string,
  ) {
    if (data.fromPharmacyId === pharmacyId) throw new BadRequestException('Pick another pharmacy to transfer from');
    const to = await this.pharmacies.get(pharmacyId);
    const from = await this.pharmacies.get(data.fromPharmacyId).catch(() => null);
    // same answer for unknown and other-org pharmacies: don't reveal which exist
    if (!to.organizationId || !from || from.organizationId !== to.organizationId) {
      throw new ForbiddenException('Transfers are only possible between pharmacies of the same organization');
    }
    const medicine = await this.transfers.findMedicine(pharmacyId, data.medicineId);
    if (!medicine) throw new NotFoundException('Medicine not found');
    const match = (await this.transfers.medicines(from.id)).find((m) => medicineKey(m) === medicineKey(medicine));
    if (!match) throw new NotFoundException(`${from.name} has no ${medicine.name}`);

    return this.transactions.run(async (tx) => {
      const transfer = await this.transfers.create(
        {
          organizationId: to.organizationId!,
          fromPharmacyId: from.id,
          toPharmacyId: pharmacyId,
          fromMedicineId: match.id,
          toMedicineId: medicine.id,
          quantity: data.quantity,
          note: data.note || null,
          requestedBy: userId,
        },
        tx,
      );
      await this.record(transfer, 'transfer.request', userId, { status: 'requested', quantity: data.quantity, medicine: medicine.name }, tx);
      return transfer;
    });
  }

  /** Sender. Out of `batchId`, or of the earliest-expiring usable batch that holds the whole quantity. */
  ship(pharmacyId: string, id: string, batchId: string | undefined, userId: string) {
    return this.transactions.run(async (tx) => {
      const t = await this.lockWithStatus(id, pharmacyId, 'from', 'requested', tx);
      const [batch] = await this.transfers.shippableBatches(t.fromMedicineId, t.quantity, batchId, tx);
      if (!batch) {
        throw new ConflictException(
          batchId
            ? `That batch is not usable or holds less than ${t.quantity}`
            : `No single usable batch holds ${t.quantity}: ship a smaller quantity in several transfers`,
        );
      }
      // ponytail: one batch per transfer, so the receiver's batch has one number and one expiry
      await this.inventory.move(
        { pharmacyId, batchId: batch.id, type: 'transfer', quantity: -t.quantity, transferId: id, userId, reason: `Transfer ${id.slice(0, 8)}` },
        tx,
      );
      const changes = {
        status: 'shipped' as const,
        fromBatchId: batch.id,
        batchNumber: batch.batchNumber,
        expiryDate: batch.expiryDate,
        unitCost: batch.unitCost,
        shippedAt: new Date(),
      };
      await this.transfers.update(id, changes, tx);
      await this.record(t, 'transfer.ship', userId, { status: 'shipped', quantity: t.quantity, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate }, tx);
      return { ...t, ...changes };
    });
  }

  /** Receiver. Into its batch with the same number and expiry (created if needed), via InventoryService.receive. */
  receive(pharmacyId: string, id: string, userId: string) {
    return this.transactions.run(async (tx) => {
      const t = await this.lockWithStatus(id, pharmacyId, 'to', 'shipped', tx);
      const { batch } = await this.inventory.receive(
        pharmacyId,
        t.toMedicineId,
        {
          batchNumber: t.batchNumber!,
          expiryDate: t.expiryDate!,
          quantity: t.quantity,
          unitCost: t.unitCost === null ? undefined : Number(t.unitCost),
          reason: `Transfer ${id.slice(0, 8)}`,
          transferId: id,
        },
        userId,
        tx,
      );
      const changes = { status: 'received' as const, toBatchId: batch.id, receivedAt: new Date() };
      await this.transfers.update(id, changes, tx);
      await this.record(t, 'transfer.receive', userId, { status: 'received', quantity: t.quantity, batchNumber: t.batchNumber }, tx);
      return { ...t, ...changes };
    });
  }

  /** Either side, while still requested (nothing has moved yet). */
  cancel(pharmacyId: string, id: string, userId: string) {
    return this.transactions.run(async (tx) => {
      const t = await this.lockWithStatus(id, pharmacyId, 'either', 'requested', tx);
      const changes = { status: 'cancelled' as const, cancelledAt: new Date() };
      await this.transfers.update(id, changes, tx);
      await this.record(t, 'transfer.cancel', userId, { status: 'cancelled' }, tx);
      return { ...t, ...changes };
    });
  }

  private async lockWithStatus(id: string, pharmacyId: string, side: 'from' | 'to' | 'either', status: Transfer['status'], tx: Tx) {
    const t = await this.transfers.lock(id, pharmacyId, side, tx);
    if (!t) throw new NotFoundException('Transfer not found');
    if (t.status !== status) throw new ConflictException(`Only ${status} transfers allow this; this one is ${t.status}`);
    return t;
  }

  /** The same entry in both pharmacies' audit logs. */
  private async record(t: Transfer, action: string, userId: string, after: object, tx: Tx) {
    for (const pharmacyId of [t.fromPharmacyId, t.toPharmacyId]) {
      await this.audit.record(
        {
          pharmacyId,
          userId,
          action,
          entity: 'transfer',
          entityId: t.id,
          before: action === 'transfer.request' ? null : { status: t.status },
          after: { ...after, fromPharmacyId: t.fromPharmacyId, toPharmacyId: t.toPharmacyId },
        },
        tx,
      );
    }
  }
}
