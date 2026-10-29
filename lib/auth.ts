import "server-only"
import { redirect } from "next/navigation"
import { cache } from "react"
import { api } from "./api"
import { getSelectedPharmacyId, getToken } from "./session"

export type Role = "owner" | "pharmacist" | "staff"
export type Pharmacy = { id: string; name: string; address: string | null; expiryWarningDays: number; role: Role }
export type Me = {
  user: { id: string; email: string; fullName: string }
  pharmacies: Pharmacy[]
}

/** The logged-in user and their pharmacies. Fetched once per request; redirects to /login without a session. */
export const getMe = cache(async (): Promise<Me> => {
  if (!(await getToken())) redirect("/login")
  return api<Me>("/auth/me")
})

/** The pharmacy picked in the switcher, or the first one. Never trusts the cookie alone. */
export async function getCurrentPharmacy(): Promise<Pharmacy> {
  const [{ pharmacies }, selected] = await Promise.all([getMe(), getSelectedPharmacyId()])
  return pharmacies.find((p) => p.id === selected) ?? pharmacies[0]
}
