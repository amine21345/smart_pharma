import { validatePriceImport, type PriceKey } from './price-import.js';

const meds: PriceKey[] = [
  { id: 'm1', name: 'Paracetamol', atcCode: 'N02BE', gtin: '6191234567890' },
  { id: 'm2', name: 'Ibuprofen', atcCode: 'M01AE', gtin: null },
  { id: 'm3', name: 'Ibuprofen 400', atcCode: 'M01AE', gtin: null },
];

describe('validatePriceImport', () => {
  it('matches by barcode, name or ATC code and reads the optional tax rate', () => {
    const csv =
      'medicine,price,taxRate\n6191234567890,4.250,7\nibuprofen 400,3,\n';
    expect(validatePriceImport(csv, meds)).toEqual({
      valid: 2,
      errors: [],
      rows: [
        { row: 2, medicineId: 'm1', sellingPrice: 4.25, taxRate: 7 },
        { row: 3, medicineId: 'm3', sellingPrice: 3 },
      ],
    });
  });

  it('reports every bad row with its spreadsheet row number', () => {
    const csv = [
      'medicine,price,taxRate',
      'Aspirin,1,0', // unknown
      'M01AE,1,0', // ambiguous ATC
      'Paracetamol,-1,0', // negative
      'Paracetamol,1.2345,0', // 4 decimals
      'Ibuprofen,2,150', // rate > 100
      'Ibuprofen,2,0',
      'ibuprofen,2,0', // duplicate
    ].join('\n');
    expect(validatePriceImport(csv, meds).errors.map((e) => e.row)).toEqual([
      2, 3, 4, 5, 6, 8,
    ]);
  });

  it('refuses a header without rows', () => {
    expect(validatePriceImport('medicine,price\n\n', meds)).toEqual({
      valid: 0,
      rows: [],
      errors: [{ row: 2, message: 'No rows under the header' }],
    });
  });

  it('needs the medicine and price columns', () => {
    expect(validatePriceImport('name,cost\nx,1', meds).errors).toEqual([
      { row: 1, message: 'Missing column(s): medicine, price' },
    ]);
  });
});
