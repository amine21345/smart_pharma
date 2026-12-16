/** CSV import of historical sales: parse + validate, no DB access (unit-tested in sales-import.spec.ts). */

export type MedicineKey = { id: string; name: string; atcCode: string | null };
export type ImportRow = {
  row: number;
  date: string;
  medicineId: string;
  quantity: number;
};
export type RowError = { row: number; message: string };

export const MAX_ERRORS = 200;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QUANTITY = /^\d+(\.\d{1,2})?$/; // >= 0, at most 2 decimals (numeric(10,2))
const MAX_QUANTITY = 99_999_999;

/** RFC 4180-ish: commas, "quoted, fields", "" escapes, CRLF or LF, optional BOM. */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') {
        field += c;
      } else if (src[i + 1] === '"') {
        field += '"'; // "" inside quotes = one quote
        i++;
      } else {
        quoted = false;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      endField();
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endRecord();
    } else {
      field += c;
    }
  }
  if (field !== '' || record.length) endRecord();
  return records;
}

/**
 * Checks every row. `row` numbers match a spreadsheet: the header is row 1.
 * Rows with quantity 0 are valid but produce no ImportRow (sale_items need quantity > 0).
 */
export function validateImport(
  text: string,
  medicines: MedicineKey[],
  opts: { today: string; importedDates: Set<string> },
): { valid: number; rows: ImportRow[]; errors: RowError[] } {
  const [header = [], ...records] = parseCsv(text);
  const names = header.map((h) => h.trim().toLowerCase());
  const col = {
    date: names.indexOf('date'),
    medicine: names.indexOf('medicine'),
    quantity: names.indexOf('quantity'),
  };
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

  // name or ATC code (case-insensitive) -> medicine ids; more than one id = ambiguous
  const byKey = new Map<string, Set<string>>();
  for (const m of medicines) {
    for (const key of [m.name, m.atcCode]) {
      if (!key) continue;
      const k = key.trim().toLowerCase();
      byKey.set(k, (byKey.get(k) ?? new Set()).add(m.id));
    }
  }

  const rows: ImportRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  let valid = 0;

  records.forEach((cells, i) => {
    const row = i + 2;
    if (cells.every((c) => c.trim() === '')) return; // blank line
    const fail = (message: string) => {
      if (errors.length < MAX_ERRORS) errors.push({ row, message });
    };
    const date = cells[col.date]?.trim() ?? '';
    const medicine = cells[col.medicine]?.trim() ?? '';
    const quantity = cells[col.quantity]?.trim() ?? '';

    // new Date('2026-02-30') rolls over to March, so compare the round trip
    if (
      !DATE.test(date) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
    ) {
      return fail(`Invalid date "${date}" (use YYYY-MM-DD)`);
    }
    if (date > opts.today) return fail(`Date ${date} is in the future`);
    if (opts.importedDates.has(date))
      return fail(`${date} already has imported sales`);

    const ids = byKey.get(medicine.toLowerCase());
    if (!ids)
      return fail(`Unknown medicine "${medicine}" (use its name or ATC code)`);
    if (ids.size > 1)
      return fail(
        `"${medicine}" matches ${ids.size} medicines; use the exact name`,
      );
    const [medicineId] = ids;

    if (!QUANTITY.test(quantity) || Number(quantity) > MAX_QUANTITY) {
      return fail(
        `Invalid quantity "${quantity}" (a number ≥ 0 with at most 2 decimals)`,
      );
    }
    const key = `${date}|${medicineId}`;
    if (seen.has(key))
      return fail(`Duplicate row for "${medicine}" on ${date}`);
    seen.add(key);

    valid++;
    if (Number(quantity) > 0)
      rows.push({ row, date, medicineId, quantity: Number(quantity) });
  });

  return { valid, rows, errors };
}
