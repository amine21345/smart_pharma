import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's dashboard/ module (plans/phase-05-dashboard.md).
export type DashboardStats = {
  medicines: number
  unitsInStock: number
  lowStock: number
  outOfStock: number
  expiringSoon: number
  expired: number
  salesToday: { sales: number; units: number; revenue: number }
  salesLast7Days: { sales: number; units: number; revenue: number }
  inventoryValue: { value: number; batchesWithoutCost: number }
  expiryWarningDays: number
}
export type TopSeller = { medicineId: string; name: string; units: number }
export type DailyMovement = { date: string; in: number; out: number }
export type Alert = {
  type: "out_of_stock" | "low_stock" | "expired" | "expiring" | "recalled" | "late_order"
  severity: "critical" | "warning"
  medicineId: string
  medicineName: string
  stock?: number
  minStock?: number
  batchId?: string
  batchNumber?: string
  expiryDate?: string
  quantity?: number
  days?: number
  recallNote?: string | null
  // late_order: one per line of a sent order past its expected day; days = days late
  orderId?: string
  supplierName?: string | null
  expectedDate?: string
}

export async function getStats() {
  return api<DashboardStats>(`${await pharmacyPath()}/dashboard/stats`)
}

export async function getTopSellers(days: number, limit: number) {
  return api<TopSeller[]>(`${await pharmacyPath()}/dashboard/top-sellers?days=${days}&limit=${limit}`)
}

export async function getMovements(days: number) {
  return api<DailyMovement[]>(`${await pharmacyPath()}/dashboard/movements?days=${days}`)
}

export async function getAlerts() {
  return api<Alert[]>(`${await pharmacyPath()}/alerts`)
}
