import "server-only"
import { api } from "./api"
import { pharmacyPath } from "./inventory"

// Contract agreed with the backend's GET /pharmacies/:id/model (plans/phase-11-model-insights.md).
type Score = { wape: number; mae: number | null }
export type OfflineHorizon = {
  horizon: 7 | 14 | 30
  model: string // "ridge"
  best_baseline: "ma7" | "last_year"
  trained_through: string
  validation: Record<string, Score> // keys: model, "ma7", "last_year"
  test: Record<string, Score>
  test_wape_by_category: Record<string, Record<string, number>> // category -> { model, best baseline }
  interval: { model: { low: number; high: number; test_coverage: number } } | null
}
export type LiveHorizon = { horizon: number; forecasts: number; medicines: number; wape: number | null; coverage: number | null }
export type ModelInfo = {
  offline: { version: string; horizons: OfflineHorizon[] } | null // null: ml-service unreachable
  live: { days: number; horizons: LiveHorizon[] }
}

export async function getModel() {
  return api<ModelInfo>(`${await pharmacyPath()}/model`)
}
