import { esc } from '../mail/mail.service.js';

type Sale = {
  receiptNumber: number | null;
  soldAt: Date | string;
  voidedAt: Date | string | null;
  discount: number | null;
  total: number | null;
  taxTotal: number | null;
  items: { medicineId: string; medicineName: string; quantity: number; gross: number | null; discount: number | null }[];
  payments: { method: string; amount: number }[];
  returns: { refundMethod: string; refundAmount: number }[];
};
type Pharmacy = { name: string; address: string | null; taxId: string | null; receiptFooter: string | null; currency: string; timezone: string };

/**
 * The receipt page (frontend app/receipt/[id]) as a mail body: same lines, plain inline-styled HTML.
 * Leaves out the prescription reference and cashier name: the mail goes to an address typed at the counter.
 */
export function receiptHtml(sale: Sale, p: Pharmacy) {
  const money = (n: number | null) => (n == null ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: p.currency }).format(n));
  const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: p.timezone }).format(new Date(sale.soldAt));
  // FEFO can split one medicine over several batches: one line per medicine.
  const lines = new Map<string, { name: string; quantity: number; net: number }>();
  for (const i of sale.items) {
    const l = lines.get(i.medicineId) ?? { name: i.medicineName, quantity: 0, net: 0 };
    lines.set(i.medicineId, { ...l, quantity: l.quantity + i.quantity, net: l.net + (i.gross ?? 0) - (i.discount ?? 0) });
  }
  const row = (label: string, value: string, bold = false) =>
    `<tr${bold ? ' style="font-weight:bold"' : ''}><td>${esc(label)}</td><td align="right">${esc(value)}</td></tr>`;
  return [
    `<div style="font-family:monospace;max-width:320px">`,
    `<p style="text-align:center"><b>${esc(p.name)}</b>${p.address ? `<br>${esc(p.address)}` : ''}${p.taxId ? `<br>Tax ID ${esc(p.taxId)}` : ''}</p>`,
    `<p>Receipt #${esc(sale.receiptNumber ?? '—')} · ${esc(when)}</p>`,
    sale.voidedAt ? '<p><b>*** VOIDED ***</b></p>' : '',
    `<table width="100%">`,
    ...[...lines.values()].map((l) => row(`${l.name} × ${Math.round(l.quantity * 100) / 100}`, money(Math.round(l.net * 1000) / 1000))),
    (sale.discount ?? 0) > 0 ? row('Discounts', `−${money(sale.discount)}`) : '',
    row('TOTAL', money(sale.total), true),
    row('of which tax', money(sale.taxTotal)),
    ...sale.payments.map((pay) => row(pay.method[0].toUpperCase() + pay.method.slice(1), money(pay.amount))),
    ...sale.returns.map((r) => row(`Returned (${r.refundMethod})`, `−${money(r.refundAmount)}`)),
    `</table>`,
    p.receiptFooter ? `<p style="text-align:center;white-space:pre-line">${esc(p.receiptFooter)}</p>` : '',
    `</div>`,
  ].join('');
}
