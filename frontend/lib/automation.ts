import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's automation/ module (plans/phase-14-automation.md).
export type JobRun = {
  id: string
  job: string // refresh_forecasts | detect_anomalies | live_accuracy
  startedAt: string
  finishedAt: string
  status: "ok" | "failed"
  counts: Record<string, unknown> | null
  error: string | null
}

/** A critical alert from GET /alerts (out of stock, expired, recalled, late order…) or stockout_soon. */
export type CriticalAlert = {
  key: string
  unread: boolean
  type: string
  medicineId: string
  medicineName: string
  batchNumber?: string
  quantity?: number
  days?: number
  leadTimeDays?: number
  supplierName?: string | null
  expectedDate?: string
}

/** Owner only: newest first, at most 50. */
export async function getJobRuns() {
  return api<JobRun[]>(`${await pharmacyPath()}/jobs`)
}

export async function getNotifications() {
  return api<{ unread: number; alerts: CriticalAlert[] }>(`${await pharmacyPath()}/notifications`)
}
