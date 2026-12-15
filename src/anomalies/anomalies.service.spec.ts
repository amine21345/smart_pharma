import { frequentFlags, lossFlags, robustZ, salesFlags, WINDOW } from './anomalies.service.js';

const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
const series = (units: number[], firstSale = day(0)) =>
  units.map((u, i) => ({ medicineId: 'm', name: 'M', firstSale, day: day(i), units: u }));

describe('robustZ', () => {
  it('divides by 1.4826 × MAD, floored at 1 so a flat history does not divide by 0', () => {
    expect(robustZ(9, [4, 5, 5, 6, 5])).toEqual({ z: 4, median: 5, mad: 1 }); // MAD 0 → 1
    const { z, mad } = robustZ(40, [0, 10, 20, 30, 40]); // MAD 10
    expect(mad).toBeCloseTo(14.826);
    expect(z).toBeCloseTo(20 / 14.826);
  });
});

describe('salesFlags', () => {
  const steady = Array.from({ length: WINDOW }, (_, i) => 5 + (i % 3)); // 5, 6, 7 → median 6, MAD 1 (scaled 1.4826)

  it('flags a spike and a drop against the 28 days before, not the day itself', () => {
    const flags = salesFlags(series([...steady, 40, 6, 0]));
    expect(flags.map((f) => [f.date, f.type, f.score])).toEqual([
      [day(WINDOW), 'sales_spike', 22.93], // 34 / 1.4826
      [day(WINDOW + 2), 'sales_drop', -4.05], // -6 / 1.4826
    ]);
    expect(flags[0].details.reason).toContain('Sold 40 units');
  });

  it('leaves |z| ≤ 4 alone and skips medicines that have not sold for 28 days yet', () => {
    expect(salesFlags(series([...steady, 11]))).toEqual([]); // 5 / 1.4826 = 3.37
    expect(salesFlags(series([...steady, 40], day(1)))).toEqual([]);
  });
});

describe('stock rules', () => {
  const loss = (units: number, recent = true) => ({
    medicineId: 'm',
    name: 'M',
    day: day(units),
    recent,
    units,
    movements: 1,
  });

  it('flags a loss far above the pharmacy’s usual loss day, once there is history', () => {
    expect(lossFlags([loss(1), loss(2), loss(30)])).toEqual([]); // fewer than 5 past losses
    const flags = lossFlags([loss(1, false), loss(2, false), loss(1, false), loss(2), loss(30)]);
    expect(flags.map((f) => [f.type, f.details.units])).toEqual([['stock_loss', 30]]);
  });

  it('flags a pharmacy-wide day with many manual reductions, with medicine null', () => {
    const rows = [...Array(WINDOW).fill(0), 6, 1].map((movements, i) => ({ day: day(i), movements }));
    expect(frequentFlags(rows, 2).map((f) => [f.date, f.medicineId, f.score])).toEqual([[day(WINDOW), null, 6]]);
    expect(frequentFlags(rows.slice(1), 2)).toEqual([]); // < 28 days of history before that day
  });
});
