import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Backend: GET /pharmacies/:id/audit (owner only, read-only).
export type AuditEntry = {
  id: string
  createdAt: string
  userId: string | null
  userName: string | null
  action: string
  entity: string
  entityId: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}

export const AUDIT_ACTIONS: Record<string, string> = {
  "medicine.price": "Price changed",
  "medicine.delete": "Medicine deleted",
  "sale.discount": "Discount above the staff limit",
  "sale.void": "Sale voided",
  "sale.return": "Customer return",
  "sale.email_receipt": "Receipt emailed",
  "anomaly.resolve": "Flag checked or dismissed",
  "stock.adjust": "Stock adjusted",
  "stock.write_off": "Stock written off",
  "stock.write_off_expired": "Expired stock written off",
  "stock.recall": "Batch recalled",
  "stock.recall_lifted": "Recall lifted",
  "count.approve": "Stock count approved",
  "count.cancel": "Stock count cancelled",
  "member.add": "Member added",
  "member.role": "Role changed",
  "member.remove": "Member removed",
  "pharmacy.settings": "Settings changed",
  "order.send": "Order sent",
  "order.receive": "Order received",
  "order.delete": "Draft order deleted",
  // phase 15: organizations, transfers, group orders
  "order.group_create": "Group order created",
  "order.grouped": "Draft merged into a group order",
  "transfer.request": "Transfer requested",
  "transfer.ship": "Transfer shipped",
  "transfer.receive": "Transfer received",
  "transfer.cancel": "Transfer cancelled",
  "org.attach": "Joined an organization",
  "org.detach": "Left an organization",
  "org.member_add": "Organization member added",
  "org.member_remove": "Organization member removed",
}

export async function listAudit(q: { action?: string; from?: string; to?: string; userId?: string; page: number }) {
  const params = new URLSearchParams({ page: String(q.page) })
  for (const k of ["action", "from", "to", "userId"] as const) if (q[k]) params.set(k, q[k]!)
  return api<{ items: AuditEntry[]; total: number; page: number; pageSize: number }>(`${await pharmacyPath()}/audit?${params}`)
}
