import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's anomalies/ module (plans/phase-12-anomaly-detection.md).
export type AnomalyType = "sales_spike" | "sales_drop" | "outside_forecast" | "stock_loss" | "frequent_adjustments" | "stock_mismatch"
export type Anomaly = {
  id: string
  medicineId: string | null // null: pharmacy-wide
  medicineName: string | null
  date: string
  type: AnomalyType
  score: number
  details: { reason: string }
  status: "open" | "checked" | "dismissed"
  note: string | null
  checkedByName: string | null
  checkedAt: string | null
}

export const ANOMALY_LABELS: Record<AnomalyType, string> = {
  sales_spike: "Sales spike",
  sales_drop: "Sales drop",
  outside_forecast: "Outside forecast",
  stock_loss: "Large stock loss",
  frequent_adjustments: "Many adjustments",
  stock_mismatch: "Stock record mismatch",
}

/** Newest first, at most 200. */
export async function getAnomalies(q: { status?: Anomaly["status"]; medicineId?: string; from?: string; to?: string }) {
  const params = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1]))
  return api<Anomaly[]>(`${await pharmacyPath()}/anomalies?${params}`)
}
