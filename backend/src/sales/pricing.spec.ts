import { PricingError, priceSale, split } from './pricing.js';

const line = (quantity: number, sellingPrice: number, extra: object = {}) => ({
  quantity,
  sellingPrice,
  packSize: 1,
  taxRate: 0,
  ...extra,
});

describe('priceSale', () => {
  it('prices whole packs exactly and takes the tax share out of tax-included prices', () => {
    // 3 units of a 3-pack at 10.000 = 10.000 (not 3 × 3.3333); 7 % VAT inside 10.700 = 0.700
    const p = priceSale([
      line(3, 10, { packSize: 3 }),
      line(1, 10.7, { taxRate: 7 }),
    ]);
    expect(p).toMatchObject({
      gross: 20.7,
      discount: 0,
      total: 20.7,
      taxTotal: 0.7,
      discountPercent: 0,
    });
    expect(p.lines).toEqual([
      { gross: 10, discount: 0, net: 10, tax: 0 },
      { gross: 10.7, discount: 0, net: 10.7, tax: 0.7 },
    ]);
  });

  it('applies line discounts, then spreads a sale discount over the lines it applies to', () => {
    const p = priceSale(
      [
        line(2, 10, { discount: { type: 'percent', value: 10 } }),
        line(1, 30, { discount: { type: 'amount', value: 2 } }),
      ],
      { type: 'amount', value: 4.6 },
    );
    // after line discounts: 18 + 28 = 46; 4.6 sale discount -> 10 % of each line
    expect(p.lines.map((l) => l.discount)).toEqual([3.8, 4.8]);
    expect(p).toMatchObject({
      gross: 50,
      discount: 8.6,
      total: 41.4,
      discountPercent: 17.2,
    });
  });

  it('keeps the sum exact when shares round', () => {
    const p = priceSale([line(1, 1), line(1, 1), line(1, 1)], {
      type: 'amount',
      value: 1,
    });
    expect(p.total).toBe(2);
    expect(p.lines.reduce((s, l) => s + l.discount, 0)).toBeCloseTo(1, 10);
  });

  it('refuses a discount bigger than what it applies to', () => {
    expect(() =>
      priceSale([line(1, 5, { discount: { type: 'amount', value: 6 } })]),
    ).toThrow(PricingError);
    expect(() =>
      priceSale([line(1, 5)], { type: 'percent', value: 101 }),
    ).toThrow(PricingError);
  });
});

describe('split', () => {
  it('splits an amount by quantity and puts the rounding left-over on the last part', () => {
    expect(split(10, [2, 1])).toEqual([6.667, 3.333]);
    expect(split(1, [1, 1, 1])).toEqual([0.333, 0.333, 0.334]);
  });
});
