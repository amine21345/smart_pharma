import { toHistory } from './forecasting.service.js';

describe('toHistory', () => {
  it('always ends on yesterday, adding a 0 day if there were no sales', () => {
    expect(toHistory([{ period: '2026-10-20', units: 4 }], '2026-10-28')).toEqual([
      { date: '2026-10-20', units: 4 },
      { date: '2026-10-28', units: 0 },
    ]);
  });

  it('keeps yesterday as-is when it had sales, and drops anything later', () => {
    expect(
      toHistory(
        [
          { period: '2026-10-28', units: 2.5 },
          { period: '2026-10-29', units: 9 }, // today: not a complete day
        ],
        '2026-10-28',
      ),
    ).toEqual([{ date: '2026-10-28', units: 2.5 }]);
  });
});
