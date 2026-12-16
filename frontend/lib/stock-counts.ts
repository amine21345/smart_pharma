import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's stock-counts/ module (plans/phase-18-stock-control.md).
export type CountStatus = "open" | "approved" | "cancelled"
export type CountSummary = {
  id: string
  status: CountStatus
  scope: string // "Full count", "Location: fridge", ...
  note: string | null
  createdAt: string
  createdBy: string | null
  closedAt: string | null
  closedBy: string | null
  lines: number
  counted: number
  gainValue: number // at unit cost, from approved adjustments
  lossValue: number // negative
}
export type CountLine = {
  id: string
  batchId: string
  batchNumber: string
  expiryDate: string
  location: string | null
  recalled: boolean
  medicineId: string
  medicineName: string
  gtin: string | null
  counted: number | null
  countedAt: string | null
  countedBy: string | null
  // Only when `revealed` (review by owner/pharmacist, or a closed count): blind counting hides them.
  unitCost?: number | null
  expected?: number | null
  difference?: number | null
  differenceValue?: number | null
  adjusted?: number | null
}
export type Count = Omit<CountSummary, "lines" | "counted" | "gainValue" | "lossValue" | "createdBy" | "closedBy"> & {
  revealed: boolean
  lines: CountLine[]
}

export async function listCounts() {
  return api<CountSummary[]>(`${await pharmacyPath()}/stock-counts`)
}

export async function getCount(id: string, review: boolean) {
  return api<Count>(`${await pharmacyPath()}/stock-counts/${id}${review ? "?review=true" : ""}`)
}
