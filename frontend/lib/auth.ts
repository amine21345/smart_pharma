import "server-only"
import { redirect } from "next/navigation"
import { cache } from "react"
import { api } from "./api"
import { getSelectedPharmacyId, getToken } from "./session"

export type Role = "owner" | "pharmacist" | "staff"
export type Pharmacy = {
  id: string
  name: string
  address: string | null
  expiryWarningDays: number
  currency: string // ISO 4217
  timezone: string // IANA; "today" and day buckets follow it
  taxId: string | null
  receiptFooter: string | null
  paymentMethods: string[] // accepted at the POS; "cash" is counted in the till
  maxStaffDiscountPercent: number
  safetyStockFromRange: boolean // auto safety stock = forecast p90 − point over the lead time
  role: Role
  organizationId: string | null // phase 15: the organization it belongs to; null = a single pharmacy
  emailDigest: boolean // this member gets the daily email digest for this pharmacy
}
export type Me = {
  user: { id: string; email: string; fullName: string }
  pharmacies: Pharmacy[]
}

/** The logged-in user and their pharmacies. Fetched once per request; redirects to /login without a session. */
export const getMe = cache(async (): Promise<Me> => {
  if (!(await getToken())) redirect("/login")
  return api<Me>("/auth/me")
})

/**
 * The pharmacy picked in the switcher, or the first one. Never trusts the cookie alone.
 * Undefined for a user with only an organization role; only the shell and /organization use this.
 */
export async function findCurrentPharmacy(): Promise<Pharmacy | undefined> {
  const [{ pharmacies }, selected] = await Promise.all([getMe(), getSelectedPharmacyId()])
  return pharmacies.find((p) => p.id === selected) ?? pharmacies[0]
}

/** Same, for everything pharmacy-scoped: a user without a pharmacy membership goes to /organization. */
export async function getCurrentPharmacy(): Promise<Pharmacy> {
  const pharmacy = await findCurrentPharmacy()
  if (!pharmacy) redirect("/organization")
  return pharmacy
}
