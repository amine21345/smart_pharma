import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"
import type { PurchaseOrder, PurchaseOrderStatus } from "./purchase-orders"

// Contract with the backend's organizations/ and transfers/ modules (plans/phase-15-multi-pharmacy.md).
export type OrgRole = "org_admin" | "org_viewer"
export type OrganizationSummary = { id: string; name: string; role: OrgRole; pharmacies: number }
export type Organization = {
  id: string
  name: string
  role: OrgRole
  pharmacies: { id: string; name: string; address: string | null; currency: string }[]
  members: { userId: string; email: string; fullName: string; role: OrgRole; since: string }[]
}
export type TransferStatus = "requested" | "shipped" | "received" | "cancelled"
export type Transfer = {
  id: string
  status: TransferStatus
  quantity: number
  note: string | null
  fromPharmacyId: string
  fromPharmacyName: string
  toPharmacyId: string
  toPharmacyName: string
  fromMedicineId: string
  toMedicineId: string
  medicineName: string // the receiving pharmacy's name for it
  batchNumber: string | null // set when shipped
  expiryDate: string | null
  createdAt: string
  shippedAt: string | null
  receivedAt: string | null
  cancelledAt: string | null
}
/** The pharmacy dashboard's numbers (GET /dashboard/stats), per location. */
export type LocationStats = {
  medicines: number
  unitsInStock: number
  lowStock: number
  outOfStock: number
  expiringSoon: number
  expired: number
  salesToday: { sales: number; units: number; revenue: number }
  salesLast7Days: { sales: number; units: number; revenue: number }
  inventoryValue: { value: number; batchesWithoutCost: number }
}
export type OrgDashboard = {
  locations: (Organization["pharmacies"][number] & {
    stats: LocationStats
    alerts: { critical: number; warning: number; top: { type: string; severity: "critical" | "warning"; medicineName: string }[] }
  })[]
  /** Per medicine (same GTIN, else same name): each location's latest forecast and the org total. */
  forecast: { medicineName: string; units7: number; units30: number; locations: Record<string, { units7: number; units30: number }> }[]
  transfers: Transfer[]
  drafts: (PurchaseOrder & { pharmacyName: string })[] // drafts a group order can combine
  groupOrders: {
    id: string
    status: PurchaseOrderStatus
    leadPharmacyId: string
    leadPharmacyName: string
    supplierName: string | null
    createdAt: string
    split: { pharmacyId: string; pharmacyName: string; lines: number; units: number }[]
  }[]
}

export function listOrganizations() {
  return api<OrganizationSummary[]>("/organizations")
}

export function getOrganization(id: string) {
  return api<Organization>(`/organizations/${id}`)
}

export function getOrgDashboard(id: string) {
  return api<OrgDashboard>(`/organizations/${id}/dashboard`)
}

/** Transfers in and out of the current pharmacy, newest first. */
export async function listTransfers() {
  return api<Transfer[]>(`${await pharmacyPath()}/transfers`)
}
