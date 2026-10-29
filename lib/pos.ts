import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's cash-sessions/ module (plans/phase-17-pos.md).
export type MethodAmount = { method: string; amount: number }
export type TillReport = {
  sales: { count: number; gross: number; discount: number; tax: number; total: number; voided: number }
  returns: { count: number; amount: number }
  payments: MethodAmount[]
  refunds: MethodAmount[]
}
export type CashSession = {
  id: string
  userId: string | null
  userName: string | null
  openingFloat: number
  openedAt: string
  closedAt: string | null
  expectedCash: number // live while open, frozen at close
  countedCash: number | null
  difference: number | null // counted - expected
  note: string | null
  report: TillReport
}
export type DayReport = {
  date: string
  sessions: Omit<CashSession, "difference" | "report">[]
  report: TillReport
}

/** The caller's open till, or null (the API answers an empty body). */
export async function getCurrentSession() {
  const s = await api<CashSession | Record<string, never>>(`${await pharmacyPath()}/cash-sessions/current`).catch(
    (err) => {
      if (err instanceof SyntaxError) return {} // empty body
      throw err
    }
  )
  return "id" in s ? (s as CashSession) : null
}

export async function getDayReport(date?: string) {
  return api<DayReport>(`${await pharmacyPath()}/cash-sessions/day${date ? `?date=${date}` : ""}`)
}
