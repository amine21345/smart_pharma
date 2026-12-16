import { parseCsv, validateImport, type MedicineKey } from './sales-import.js';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, CRLF and a BOM', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
  });
});

describe('validateImport', () => {
  const medicines: MedicineKey[] = [
    { id: 'm1', name: 'Paracetamol 500', atcCode: 'N02BE' },
    { id: 'm2', name: 'Ibuprofen', atcCode: 'M01AE' },
    { id: 'm3', name: 'Ibuprofen Kids', atcCode: 'M01AE' }, // same ATC code -> ambiguous by code
  ];
  const opts = { today: '2026-10-29', importedDates: new Set(['2026-01-05']) };
  const run = (body: string) =>
    validateImport(`date,medicine,quantity\n${body}`, medicines, opts);

  it('accepts names or ATC codes, fractional quantities, and skips storing zeros', () => {
    const result = run(
      '2026-01-01,n02be,3.67\n2026-01-01,IBUPROFEN,0\n\n2026-01-02,"Paracetamol 500",2',
    );
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(3);
    expect(result.rows).toEqual([
      { row: 2, date: '2026-01-01', medicineId: 'm1', quantity: 3.67 },
      { row: 5, date: '2026-01-02', medicineId: 'm1', quantity: 2 },
    ]);
  });

  it('reports each bad row with its spreadsheet row number', () => {
    const { errors, valid } = run(
      [
        '1/2/2014,N02BE,1', // not ISO
        '2026-02-30,N02BE,1', // no such day
        '2027-01-01,N02BE,1', // future
        '2026-01-05,N02BE,1', // already imported
        '2026-01-06,Aspirin,1', // unknown
        '2026-01-06,M01AE,1', // ambiguous code
        '2026-01-06,N02BE,1.234', // 3 decimals
        '2026-01-06,N02BE,-1', // negative
        '2026-01-07,N02BE,1',
        '2026-01-07,Paracetamol 500,2', // duplicate of the row above
      ].join('\n'),
    );
    expect(valid).toBe(1);
    expect(errors.map((e) => e.row)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 11]);
    expect(errors[4].message).toContain('Unknown medicine "Aspirin"');
  });

  it('refuses an empty file or a header without rows', () => {
    for (const csv of ['', '\n', 'date,medicine,quantity\n']) {
      const result = validateImport(csv, medicines, opts);
      expect(result.valid).toBe(0);
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it('requires the three columns, in any order', () => {
    expect(
      validateImport('medicine,date\nx,y', medicines, opts).errors,
    ).toEqual([{ row: 1, message: 'Missing column(s): quantity' }]);
    expect(
      validateImport(
        'Quantity,Medicine,Date\n4,N02BE,2026-01-01',
        medicines,
        opts,
      ).rows,
    ).toHaveLength(1);
  });
});
