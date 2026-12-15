/** CSV bulk price update: parse + validate, no DB access (unit-tested in price-import.spec.ts). */
import { MAX_ERRORS, parseCsv, type RowError } from '../sales/sales-import.js';

export type PriceKey = {
  id: string;
  name: string;
  atcCode: string | null;
  gtin: string | null;
};
export type PriceRow = {
  row: number;
  medicineId: string;
  sellingPrice: number;
  taxRate?: number;
};

const PRICE = /^\d+(\.\d{1,3})?$/; // numeric(12,3)
const RATE = /^\d+(\.\d{1,2})?$/;
const MAX_PRICE = 999_999_999;

/**
 * Columns: `medicine` (barcode, name or ATC code), `price` (per pack, tax included),
 * optional `taxRate` (percent; empty keeps the current rate). The header is row 1.
 */
export function validatePriceImport(
  text: string,
  medicines: PriceKey[],
): { valid: number; rows: PriceRow[]; errors: RowError[] } {
  const [header = [], ...records] = parseCsv(text);
  const names = header.map((h) => h.trim().toLowerCase());
  const col = {
    medicine: names.indexOf('medicine'),
    price: names.indexOf('price'),
  };
  const rateCol = names.indexOf('taxrate');
  const missing = Object.entries(col)
    .filter(([, i]) => i < 0)
    .map(([name]) => name);
  if (missing.length) {
    return {
      valid: 0,
      rows: [],
      errors: [{ row: 1, message: `Missing column(s): ${missing.join(', ')}` }],
    };
  }
  if (!records.some((r) => r.some((c) => c.trim() !== ''))) {
    return { valid: 0, rows: [], errors: [{ row: 2, message: 'No rows under the header' }] };
  }

  // barcode, name or ATC code (case-insensitive) -> medicine ids; more than one id = ambiguous
  const byKey = new Map<string, Set<string>>();
  for (const m of medicines) {
    for (const key of [m.gtin, m.name, m.atcCode]) {
      if (!key) continue;
      const k = key.trim().toLowerCase();
      byKey.set(k, (byKey.get(k) ?? new Set()).add(m.id));
    }
  }

  const rows: PriceRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();

  records.forEach((cells, i) => {
    const row = i + 2;
    if (cells.every((c) => c.trim() === '')) return;
    const fail = (message: string) => {
      if (errors.length < MAX_ERRORS) errors.push({ row, message });
    };
    const medicine = cells[col.medicine]?.trim() ?? '';
    const price = cells[col.price]?.trim() ?? '';
    const rate = rateCol < 0 ? '' : (cells[rateCol]?.trim() ?? '');

    const ids = byKey.get(medicine.toLowerCase());
    if (!ids)
      return fail(
        `Unknown medicine "${medicine}" (use its barcode, name or ATC code)`,
      );
    if (ids.size > 1)
      return fail(
        `"${medicine}" matches ${ids.size} medicines; use the exact name or barcode`,
      );
    const [medicineId] = ids;

    if (!PRICE.test(price) || Number(price) > MAX_PRICE) {
      return fail(
        `Invalid price "${price}" (a number ≥ 0 with at most 3 decimals)`,
      );
    }
    if (rate !== '' && (!RATE.test(rate) || Number(rate) > 100)) {
      return fail(`Invalid tax rate "${rate}" (a percent from 0 to 100)`);
    }
    if (seen.has(medicineId)) return fail(`Duplicate row for "${medicine}"`);
    seen.add(medicineId);

    rows.push({
      row,
      medicineId,
      sellingPrice: Number(price),
      ...(rate !== '' && { taxRate: Number(rate) }),
    });
  });

  return { valid: rows.length, rows, errors };
}
