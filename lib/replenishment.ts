import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's replenishment/ module (plans/phase-09-replenishment.md).
export type Suggestion = {
  medicineId: string
  medicineName: string
  atcCode: string | null
  stockNow: number // usable today
  usableStock: number // batches expiring after today + leadTimeDays: what's left when the order arrives
  onOrder: number // draft + sent purchase orders
  leadTimeDays: number
  forecast: {
    generatedAt: string
    historyEnd: string
    method: "model" | "baseline"
    units7: number
    units14: number
    units30: number
  } | null
  leadDemand: number
  safetyStock: number
  safetyStockSource: "auto" | "range" | "override"
  targetStock: number
  suggestedQuantity: number // integer: max(0, ceil(target − usable − onOrder))
  stockout: { date: string; days: number } | null // within 30 days
  expiryRisk: { batchId: string; batchNumber: string; expiryDate: string; quantity: number; unitsAtRisk: number }[]
  dismissed: boolean
}

/** Every live medicine, stockout soonest first, then biggest suggestion. The page decides what to hide. */
export async function listSuggestions() {
  return api<Suggestion[]>(`${await pharmacyPath()}/replenishment`)
}
