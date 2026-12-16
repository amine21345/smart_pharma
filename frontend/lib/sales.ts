import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's sales/ module (plans/phase-04-sales.md).
export type SaleSource = "app" | "import"
export type Sale = {
  id: string
  soldAt: string
  source: SaleSource
  userName: string | null
  voidedAt: string | null
  totalUnits: number
  total: number | null // paid, tax included; null for imported history
  taxTotal: number | null
  discount: number | null
  receiptNumber: number | null
  prescriptionRef: string | null
  cashSessionId: string | null
  payments: { method: string; amount: number }[]
  returns: { id: string; reason: string; refundMethod: string; refundAmount: number; userName: string | null; createdAt: string }[]
  items: {
    id: string
    gross: number | null // quantity × unit price
    discount: number | null // its share of line and sale discounts
    returnedQuantity: number
    medicineId: string
    medicineName: string
    batchNumber: string | null
    quantity: number
    unitPrice: number | null // snapshot at sale time, per unit
    taxRate: number | null
  }[]
}
export type SalesPeriod = { period: string; units: number; revenue: number | null }

export async function listSales(q: { from?: string; to?: string; source?: SaleSource; page?: number }) {
  const params = new URLSearchParams({ page: String(q.page ?? 1) })
  if (q.from) params.set("from", q.from)
  if (q.to) params.set("to", q.to)
  if (q.source) params.set("source", q.source)
  return api<{ items: Sale[]; total: number; page: number; pageSize: number }>(`${await pharmacyPath()}/sales?${params}`)
}

/** Units sold per period from `from` on. Without `medicineId`: every medicine in the pharmacy. */
export async function salesSummary(medicineId: string | undefined, groupBy: "day" | "week" | "month", from: string) {
  const params = new URLSearchParams({ groupBy, from, ...(medicineId && { medicineId }) })
  return api<SalesPeriod[]>(`${await pharmacyPath()}/sales/summary?${params}`)
}

export async function getSale(id: string) {
  return api<Sale>(`${await pharmacyPath()}/sales/${id}`)
}
