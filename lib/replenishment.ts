import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's replenishment/ module (plans/phase-09-replenishment.md, extended in phase 13).
export type LeadTimeSource = "measured" | "promised" | "medicine"
/** One supplier that has this medicine in its catalog, with the suggestion recalculated for its terms. */
export type SupplierOption = {
  supplierId: string
  supplierName: string
  unitPrice: number
  leadTimeDays: number
  leadTimeSource: Exclude<LeadTimeSource, "medicine">
  promisedLeadTimeDays: number
  ordersReceived: number
  medianLeadDays: number | null
  onTimeRate: number | null
  packSize: number
  minOrderQuantity: number
  arrivesBeforeStockout: boolean
  suggestedQuantity: number
}
export type Suggestion = {
  medicineId: string
  medicineName: string
  atcCode: string | null
  stockNow: number // usable today
  usableStock: number // batches expiring after today + leadTimeDays: what's left when the order arrives
  onOrder: number // draft + sent purchase orders
  incomingTransfers: number // phase 15: requested + shipped transfers into this pharmacy; count like an order
  /** Phase 15: a sibling of the org that can spare stock, suggested before ordering. The order covers the rest. */
  transfer: {
    fromPharmacyId: string
    fromPharmacyName: string
    fromMedicineId: string
    quantity: number
    available: number // what they can spare
    reason: "surplus" | "expiry_risk"
    surplus: number // their stock above their own target
    unitsAtRisk: number // their units likely to expire before they sell
    theirStock: number
    theirTarget: number
    orderWithoutTransfer: number
  } | null
  leadTimeDays: number // from the pre-selected supplier, else the medicine's own
  leadTimeSource: LeadTimeSource
  supplierId: string | null // pre-selected: the cheapest that arrives before the stockout
  suppliers: SupplierOption[] // cheapest first; [] = no catalog, phase 9 behaviour
  shelfLifeDays: number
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
  neededQuantity: number // integer: max(0, ceil(target − usable − onOrder))
  shelfLifeCap: number | null // most the forecast sells within the shelf life; null = no forecast
  packSize: number
  minOrderQuantity: number
  suggestedQuantity: number // min(needed, cap), rounded up to whole packs and the MOQ
  stockout: { date: string; days: number } | null // within 30 days
  expiryRisk: { batchId: string; batchNumber: string; expiryDate: string; quantity: number; unitsAtRisk: number }[]
  dismissed: boolean
}

/** Every live medicine, stockout soonest first, then biggest suggestion. The page decides what to hide. */
export async function listSuggestions() {
  return api<Suggestion[]>(`${await pharmacyPath()}/replenishment`)
}
