import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"
import { LOSS_REASONS, REPORTS, type ReportName, type Row, takes } from "./report-specs"
import { today } from "./stock"

export type ReportParams = { from: string; to: string; by?: string; date?: string; days: number }

/** Period defaults to month-to-date (pharmacy days); invalid input falls back to the defaults. */
export function readParams(sp: Record<string, string | string[] | undefined>, timezone: string): ReportParams {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined)
  const iso = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined)
  const now = today(timezone)
  const days = Number(one("days"))
  return {
    from: iso(one("from")) ?? `${now.slice(0, 8)}01`,
    to: iso(one("to")) ?? now,
    by: one("by"),
    date: iso(one("date")) ?? now,
    days: Number.isInteger(days) && days > 0 && days <= 3650 ? days : 90,
  }
}

export async function fetchReport(name: ReportName, p: ReportParams): Promise<Row[]> {
  const spec = REPORTS[name]
  const q = new URLSearchParams()
  if (takes(name, "range")) {
    q.set("from", p.from)
    q.set("to", p.to)
  }
  if (takes(name, "date")) q.set("date", p.date ?? "")
  if (takes(name, "days")) q.set("days", String(p.days))
  const by = "groups" in spec && p.by && p.by in spec.groups ? p.by : undefined
  if (by) q.set("by", by)
  const { rows } = await api<{ rows: Row[] }>(`${await pharmacyPath()}/reports/${spec.path}?${q}`)
  if (name === "losses" && (by ?? "category") === "category") {
    return rows.map((r) => ({ ...r, label: LOSS_REASONS[String(r.key)] ?? r.label }))
  }
  return rows
}
