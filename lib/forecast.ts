import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's forecasting/ module (plans/phase-08-integrate-ml.md).
export type ForecastError = "not_enough_history" | "unavailable"
export type Forecast = {
  modelVersion: string | null
  generatedAt: string
  historyEnd: string
  horizons: {
    horizon: 7 | 14 | 30
    units: number
    low: number | null // p10–p90 range; null for forecasts saved before phase 11
    high: number | null
    method: "model" | "baseline"
    drivers: { label: string; units: number }[] // top 3 model contributions vs an average day; [] for the baseline
  }[]
}
export type ForecastResult = { forecast: Forecast | null; stale: boolean; error: ForecastError | null }

/** Latest saved forecast. Never calls the ML service, so it works while that's down. */
export async function getForecast(medicineId: string) {
  return api<ForecastResult>(`${await pharmacyPath()}/medicines/${medicineId}/forecast`)
}
