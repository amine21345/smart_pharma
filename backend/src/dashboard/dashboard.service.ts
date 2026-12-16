import { Injectable } from '@nestjs/common';
import { InventoryService } from '../inventory/inventory.service.js';
import { PharmaciesService } from '../pharmacies/pharmacies.service.js';
import { DashboardRepository } from './dashboard.repository.js';

export type Alert = {
  type: 'out_of_stock' | 'low_stock' | 'expired' | 'expiring' | 'recalled' | 'late_order';
  severity: 'critical' | 'warning';
  medicineId: string;
  medicineName: string;
  // medicine-level alerts (out_of_stock, low_stock)
  stock?: number;
  minStock?: number;
  // batch-level alerts (expired, expiring, recalled); days < 0 = already expired
  batchId?: string;
  batchNumber?: string;
  expiryDate?: string;
  quantity?: number;
  days?: number;
  recallNote?: string | null;
  // late_order: one per line of a sent order past its expected day (days = days late)
  orderId?: string;
  supplierName?: string | null;
  expectedDate?: string;
};

/** Critical first, then batch alerts by expiry date, then medicine name. */
export function sortAlerts(alerts: Alert[]): Alert[] {
  const rank = (a: Alert) => (a.severity === 'critical' ? 0 : 1);
  return [...alerts].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.expiryDate ?? '9999').localeCompare(b.expiryDate ?? '9999') ||
      a.medicineName.localeCompare(b.medicineName),
  );
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly dashboard: DashboardRepository,
    private readonly pharmacies: PharmaciesService,
    private readonly inventory: InventoryService,
  ) {}

  async stats(pharmacyId: string) {
    const { expiryWarningDays } = await this.pharmacies.get(pharmacyId);
    return { ...(await this.dashboard.stats(pharmacyId, expiryWarningDays)), expiryWarningDays };
  }

  topSellers(pharmacyId: string, days: number, limit: number) {
    return this.dashboard.topSellers(pharmacyId, days, limit);
  }

  movements(pharmacyId: string, days: number) {
    return this.dashboard.movements(pharmacyId, days);
  }

  async alerts(pharmacyId: string): Promise<Alert[]> {
    const { expiryWarningDays } = await this.pharmacies.get(pharmacyId);
    const [stock, batches, recalled, late] = await Promise.all([
      this.dashboard.stockAlerts(pharmacyId),
      this.inventory.expiring(pharmacyId, expiryWarningDays), // qty > 0, expired or within the window, not recalled
      this.inventory.recalled(pharmacyId), // qty > 0: until written off or returned
      this.dashboard.lateOrderLines(pharmacyId),
    ]);
    return sortAlerts([
      ...stock.map(
        (m): Alert =>
          m.stock === 0
            ? { type: 'out_of_stock', severity: 'critical', ...m }
            : { type: 'low_stock', severity: 'warning', ...m },
      ),
      ...batches.map(
        (b): Alert => ({
          type: b.daysLeft < 0 ? 'expired' : 'expiring',
          severity: b.daysLeft < 0 ? 'critical' : 'warning',
          medicineId: b.medicineId,
          medicineName: b.medicineName,
          batchId: b.batchId,
          batchNumber: b.batchNumber,
          expiryDate: b.expiryDate,
          quantity: b.quantity,
          days: b.daysLeft,
        }),
      ),
      ...recalled.map(
        (b): Alert => ({
          type: 'recalled',
          severity: 'critical',
          medicineId: b.medicineId,
          medicineName: b.medicineName,
          batchId: b.batchId,
          batchNumber: b.batchNumber,
          expiryDate: b.expiryDate,
          quantity: b.quantity,
          recallNote: b.recallNote,
        }),
      ),
      ...late.map((l): Alert => ({ type: 'late_order', severity: 'warning', ...l })),
    ]);
  }
}
