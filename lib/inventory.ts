import "server-only"
import { notFound } from "next/navigation"
import { ApiError, api } from "./api"
import { getCurrentPharmacy } from "./auth"

// Shapes returned by the backend's medicines/ and inventory/ modules.
export type Medicine = {
  id: string
  name: string
  genericName: string | null
  atcCode: string | null
  form: string | null
  strength: string | null
  minStock: number
  leadTimeDays: number // supplier lead time, 1–90
  safetyStock: number | null // null = auto (0.5 × 7-day forecast)
  shelfLifeDays: number // typical shelf life of a new delivery (assumption); caps reorder suggestions
  sellingPrice: number | null // per pack, tax included; null = not priced, can't be sold
  taxRate: number // percent
  gtin: string | null // barcode
  prescriptionRequired: boolean
  packSize: number // units per pack; stock and sale quantities are always units
  sellBy: "unit" | "pack"
  createdAt: string
  stock: number // non-expired batches only
  nearestExpiry: string | null // earliest batch still holding stock; may be in the past
}
export type Batch = {
  id: string
  batchNumber: string
  expiryDate: string
  quantity: number
  unitCost: string | null
  location: string | null // shelf, fridge, back store
  recalledAt: string | null // recalled: not sellable, not counted as stock
  recallNote: string | null
  receivedAt: string
  expired: boolean
}
export type PriceChange = {
  oldPrice: number | null
  newPrice: number | null
  oldTaxRate: number | null
  newTaxRate: number | null
  userName: string | null
  changedAt: string
}
/** Per unit, tax excluded, against the latest batch cost. Null until both a price and a cost exist. */
export type Margin = { unitPrice: number; unitCost: number; amount: number; percent: number | null }
export type MovementType = "receive" | "sale" | "adjust" | "return" | "expire" | "transfer" // transfer: - shipped to / + received from another pharmacy of the org
export type MovementCategory = "expired" | "damaged" | "recalled" | "lost" | "count" | "other"
export type Movement = {
  id: string
  type: MovementType
  quantity: number // signed: + into stock, - out
  reason: string | null
  category: MovementCategory | null // why stock was lost or corrected (write-offs, counts)
  createdAt: string
  batchNumber: string
}
export type ExpiringBatch = {
  batchId: string
  batchNumber: string
  expiryDate: string
  quantity: number
  unitCost: number | null
  daysLeft: number
  medicineId: string
  medicineName: string
}

/** API path of the pharmacy the user is working in (validated against their memberships). */
export async function pharmacyPath() {
  return `/pharmacies/${(await getCurrentPharmacy()).id}`
}

export async function listMedicines(q: { search?: string; lowStock?: boolean; page?: number }) {
  const params = new URLSearchParams()
  if (q.search) params.set("search", q.search)
  if (q.lowStock) params.set("lowStock", "true")
  params.set("page", String(q.page ?? 1))
  return api<{ items: Medicine[]; total: number; page: number; pageSize: number }>(
    `${await pharmacyPath()}/medicines?${params}`
  )
}

/** Every medicine, for pickers. ponytail: fetches all pages (capped at 1000 medicines); switch to a search-as-you-type combobox if pharmacies outgrow that. */
export async function listAllMedicines() {
  const first = await listMedicines({ page: 1 })
  const pages = Math.min(Math.ceil(first.total / first.pageSize), 50)
  const rest = await Promise.all(Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => listMedicines({ page: i + 2 })))
  return [first, ...rest].flatMap((r) => r.items)
}

export async function getMedicine(id: string) {
  try {
    return await api<Medicine & { batches: Batch[]; movements: Movement[]; priceHistory: PriceChange[]; margin: Margin | null }>(
      `${await pharmacyPath()}/medicines/${id}`
    )
  } catch (err) {
    // 404 = not in this pharmacy (or deleted); 400 = not a valid id
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound()
    throw err
  }
}

export async function getExpiring(days: number) {
  return api<ExpiringBatch[]>(`${await pharmacyPath()}/alerts/expiring?days=${days}`)
}
