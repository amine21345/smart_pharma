import "server-only"
import { notFound } from "next/navigation"
import { ApiError, api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's suppliers/ and purchase-orders/ modules (plans/phase-09-replenishment.md).
export type Supplier = { id: string; name: string; phone: string | null; email: string | null }
export type PurchaseOrderStatus = "draft" | "sent" | "received"
export type PurchaseOrder = {
  id: string
  status: PurchaseOrderStatus
  supplierId: string | null
  supplierName: string | null
  note: string | null
  itemCount: number
  totalUnits: number
  createdAt: string
  sentAt: string | null
  receivedAt: string | null
}
export type PurchaseOrderItem = {
  id: string
  medicineId: string
  medicineName: string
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
