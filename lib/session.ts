import "server-only"
import { cookies } from "next/headers"

// The backend's JWT lives only in an httpOnly cookie: browser JS never sees it.
export const SESSION_COOKIE = "sp_session"
const PHARMACY_COOKIE = "sp_pharmacy"

const options = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 7, // same as the backend JWT lifetime
}

export async function getToken() {
  return (await cookies()).get(SESSION_COOKIE)?.value
}

export async function setSession(token: string) {
  ;(await cookies()).set(SESSION_COOKIE, token, options)
}

export async function clearSession() {
  const jar = await cookies()
  jar.delete(SESSION_COOKIE)
  jar.delete(PHARMACY_COOKIE)
}

/** Which pharmacy the user is working in. Only a preference: always check it against /auth/me. */
export async function getSelectedPharmacyId() {
  return (await cookies()).get(PHARMACY_COOKIE)?.value
}

export async function setSelectedPharmacyId(id: string) {
  ;(await cookies()).set(PHARMACY_COOKIE, id, options)
}
