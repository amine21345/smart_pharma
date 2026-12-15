import "server-only"
import { notFound } from "next/navigation"
import { ApiError, api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's suppliers/ and purchase-orders/ modules (plans/phase-09-replenishment.md).
export type Supplier = {
  id: string
  name: string
  phone: string | null
  email: string | null
  // measured over received orders (plans/phase-13): lead time = received day − sent day
  ordersReceived: number
  medianLeadDays: number | null
  onTimeRate: number | null // 0–1, received by the expected day; null = no order with an expected date yet
}
/** One line of a supplier's catalog. Quantities are units, price is per unit. */
export type SupplierProduct = {
  id: string
  supplierId: string
  medicineId: string
  medicineName: string
  unitPrice: number
  leadTimeDays: number // promised
  minOrderQuantity: number
  packSize: number
  active: boolean
}
export type PurchaseOrderStatus = "draft" | "sent" | "received"
export type PurchaseOrder = {
  id: string
  status: PurchaseOrderStatus
  pharmacyId: string
  organizationId: string | null // phase 15: set = group order (lines delivered to several pharmacies of the org)
  supplierId: string | null
  supplierName: string | null
  note: string | null
  itemCount: number
  totalUnits: number
  createdAt: string
  sentAt: string | null
  expectedAt: string | null // sentAt + the longest promised lead time among its lines
  receivedAt: string | null
  late: boolean // sent, and the expected day is over
}
export type PurchaseOrderItem = {
  id: string
  medicineId: string
  medicineName: string
  pharmacyId: string // where the line is delivered: the order's own pharmacy, or another one for a group order
  pharmacyName: string
  quantity: number
  unitCost: number | string | null // the contract doesn't say; numeric columns elsewhere come back as strings (Batch.unitCost)
  receivedQuantity: number | null // the rest are set once the order is received
  batchId: string | null
  batchNumber: string | null
  expiryDate: string | null
}

export const PO_STATUSES: PurchaseOrderStatus[] = ["draft", "sent", "received"]

export async function listSuppliers() {
  return api<Supplier[]>(`${await pharmacyPath()}/suppliers`)
}

export async function listSupplierProducts(supplierId: string) {
  return api<SupplierProduct[]>(`${await pharmacyPath()}/suppliers/${supplierId}/products`)
}

export async function listPurchaseOrders(status: PurchaseOrderStatus) {
  return api<PurchaseOrder[]>(`${await pharmacyPath()}/purchase-orders?status=${status}`)
}

export async function getPurchaseOrder(id: string) {
  try {
    return await api<PurchaseOrder & { items: PurchaseOrderItem[] }>(`${await pharmacyPath()}/purchase-orders/${id}`)
  } catch (err) {
    // 404 = not in this pharmacy (or deleted); 400 = not a valid id
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound()
    throw err
  }
}
