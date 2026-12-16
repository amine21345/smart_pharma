import { esc, type Mail } from '../mail/mail.service.js';

type Member = { email: string; fullName: string; emailDigest: boolean };
type Critical = {
  type: string;
  medicineName: string;
  batchNumber?: string;
  days?: number;
  leadTimeDays?: number;
  supplierName?: string | null;
};
type Waiting = { medicineName: string; suggestedQuantity: number };

const label = (a: Critical) =>
  ({
    out_of_stock: 'out of stock',
    expired: `batch ${a.batchNumber} expired`,
    recalled: `batch ${a.batchNumber} recalled`,
    late_order: `order from ${a.supplierName ?? 'supplier'} ${a.days} day(s) late`,
    stockout_soon: `runs out in ${a.days} day(s), lead time ${a.leadTimeDays} day(s)`,
  })[a.type] ?? a.type;

const list = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

/**
 * One mail per opted-in member; none at all when there is nothing critical and no suggestion waiting.
 * ponytail: the content is per pharmacy (every member can see alerts and suggestions); per-role content when roles differ.
 */
export function digestMails(pharmacyName: string, members: Member[], critical: Critical[], waiting: Waiting[]): Mail[] {
  if (!critical.length && !waiting.length) return [];
  const subject = `${pharmacyName}: ${critical.length} critical alert(s), ${waiting.length} suggestion(s) waiting`;
  const body = [
    critical.length && `<h3>Critical alerts</h3>${list(critical.map((a) => `<b>${esc(a.medicineName)}</b>: ${esc(label(a))}`))}`,
    waiting.length &&
      `<h3>Reorder suggestions waiting</h3>${list(waiting.map((s) => `<b>${esc(s.medicineName)}</b>: order ${s.suggestedQuantity}`))}`,
    process.env.FRONTEND_URL && `<p><a href="${esc(process.env.FRONTEND_URL)}">Open SmartPharma</a></p>`,
  ]
    .filter(Boolean)
    .join('');
  return members
    .filter((m) => m.emailDigest)
    .map((m) => ({
      to: m.email,
      subject,
      html: `<p>Hello ${esc(m.fullName)},</p><p>Today at <b>${esc(pharmacyName)}</b>:</p>${body}`,
    }));
}
