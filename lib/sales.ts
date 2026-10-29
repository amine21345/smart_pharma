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
  items: { medicineId: string; medicineName: string; batchNumber: string | null; quantity: number }[]
}
export type SalesPeriod = { period: string; units: number }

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
