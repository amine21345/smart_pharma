// Pure stock helpers, safe to use on server and client.

/** Whole days from `from` to `to` (both YYYY-MM-DD). Negative = `to` is in the past. */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}

/** `date` (YYYY-MM-DD) shifted by `days` (negative = earlier). */
export function addDays(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
}

/** Today (YYYY-MM-DD) in the pharmacy's timezone; en-CA formats dates as ISO. */
export function today(timeZone = "UTC") {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date())
}

/** Money in the pharmacy's currency (TND shows millimes, IDR whole rupiah). Null = no price. */
export function formatMoney(amount: number | null | undefined, currency: string) {
  if (amount == null) return "—"
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount)
}

export type Status = { label: string; tone: "red" | "amber" }

/**
 * Badges for a medicine. Red = act now (expired stock on the shelf, nothing left).
 * Amber = act soon (below minimum, a batch expiring within `warningDays`, the pharmacy's setting).
 * `stock` already excludes expired batches; `nearestExpiry` is the earliest batch still holding stock.
 */
export function medicineStatus(
  m: { stock: number; minStock: number; nearestExpiry: string | null },
  warningDays: number,
  on: string = today()
): Status[] {
  const out: Status[] = []
  const days = m.nearestExpiry ? daysBetween(on, m.nearestExpiry) : null

  if (days !== null && days < 0) out.push({ label: "Expired stock", tone: "red" })
  if (m.stock === 0) out.push({ label: "Out of stock", tone: "red" })
  else if (m.stock < m.minStock) out.push({ label: "Low stock", tone: "amber" })
  if (days !== null && days >= 0 && days <= warningDays) out.push(expiresIn(days))
  return out
}

export function expiresIn(days: number): Status {
  if (days < 0) return { label: "Expired", tone: "red" }
  return { label: days === 0 ? "Expires today" : `Expires in ${days}d`, tone: "amber" }
}

export function formatQty(n: number) {
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 })
}

/** Chart axis ticks: 28000 -> "28K", so large pharmacies fit the narrow axis. */
export function compactQty(n: number) {
  return n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })
}

/** Write-off / correction categories (stock_movements.category). "count" is set by approved stock counts only. */
export const MOVEMENT_CATEGORIES = {
  expired: "Expired",
  damaged: "Damaged / broken",
  recalled: "Recalled",
  lost: "Lost / stolen",
  count: "Stock count",
  other: "Other",
} as const
