import { sortAlerts, type Alert } from './dashboard.service.js';

describe('sortAlerts', () => {
  const a = (type: Alert['type'], name: string, expiryDate?: string): Alert => ({
    type,
    severity: type === 'out_of_stock' || type === 'expired' ? 'critical' : 'warning',
    medicineId: name,
    medicineName: name,
    expiryDate,
  });

  it('puts critical first, then batch alerts by expiry date, then medicine name', () => {
    const sorted = sortAlerts([
      a('low_stock', 'Zinc'),
      a('expiring', 'Bravo', '2026-12-01'),
      a('out_of_stock', 'Bravo'),
      a('expiring', 'Alpha', '2026-11-15'),
      a('expired', 'Charlie', '2026-10-01'),
      a('low_stock', 'Alpha'),
      a('out_of_stock', 'Alpha'),
    ]);
    expect(sorted.map((x) => `${x.type}:${x.medicineName}`)).toEqual([
      'expired:Charlie',
      'out_of_stock:Alpha',
      'out_of_stock:Bravo',
      'expiring:Alpha',
      'expiring:Bravo',
      'low_stock:Alpha',
      'low_stock:Zinc',
    ]);
  });
});
