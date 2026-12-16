// ponytail: copy of backend/src/sales/pricing.ts (tested there) so the POS shows totals as you type.
// The backend recomputes every sale; keep the two files identical when either changes.
/** Sale money math: pure. Prices include tax; money has 3 decimals. */

export type Discount = { type: 'percent' | 'amount'; value: number };
export type PriceLine = {
  quantity: number; // units
  sellingPrice: number; // per pack, tax included
  packSize: number;
  taxRate: number; // percent
  discount?: Discount;
};

export class PricingError extends Error {}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** `amount` split in proportion to `weights` (3 decimals); the rounding left-over goes on the last part. */
export function split(amount: number, weights: number[]) {
  const sum = weights.reduce((s, w) => s + w, 0);
  const parts = weights.map((w) => (sum > 0 ? round3((amount * w) / sum) : 0));
  if (parts.length)
    parts[parts.length - 1] = round3(
      amount - parts.slice(0, -1).reduce((s, p) => s + p, 0),
    );
  return parts;
}

function discountOf(base: number, d: Discount | undefined, what: string) {
  if (!d || d.value === 0) return 0;
  const amount =
    d.type === 'percent' ? round3((base * d.value) / 100) : d.value;
  if (d.value < 0 || amount > base)
    throw new PricingError(
      `The ${what} discount is more than the amount it applies to`,
    );
  return amount;
}

/**
 * Line gross = quantity × pack price / pack size (so whole packs are exact). Line discounts come off
 * first, then the sale discount is spread over the lines in proportion to what is left. Each line's
 * tax share = net × rate / (100 + rate). `discountPercent` = all discounts / gross, for approval limits.
 */
export function priceSale(lines: PriceLine[], saleDiscount?: Discount) {
  const gross = lines.map((l) =>
    round3((l.quantity * l.sellingPrice) / l.packSize),
  );
  const lineDiscount = lines.map((l, i) =>
    discountOf(gross[i], l.discount, 'line'),
  );
  const afterLines = gross.map((g, i) => round3(g - lineDiscount[i]));
  const subtotal = round3(afterLines.reduce((s, a) => s + a, 0));
  const shares = split(discountOf(subtotal, saleDiscount, 'sale'), afterLines);

  const priced = lines.map((l, i) => {
    const discount = round3(lineDiscount[i] + shares[i]);
    const net = round3(gross[i] - discount);
    return {
      gross: gross[i],
      discount,
      net,
      tax: round3((net * l.taxRate) / (100 + l.taxRate)),
    };
  });
  const sum = (k: 'gross' | 'discount' | 'net' | 'tax') =>
    round3(priced.reduce((s, l) => s + l[k], 0));
  const totalGross = sum('gross');
  const discount = sum('discount');
  return {
    lines: priced,
    gross: totalGross,
    discount,
    total: sum('net'),
    taxTotal: sum('tax'),
    discountPercent:
      totalGross > 0 ? Math.round((discount / totalGross) * 10000) / 100 : 0,
  };
}
