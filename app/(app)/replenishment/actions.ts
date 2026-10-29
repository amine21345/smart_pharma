"use server"

import { refresh } from "next/cache"
import type { ActionResult } from "@/components/action-button"
import type { FormState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import { pharmacyPath } from "@/lib/inventory"

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim()

function failure(err: unknown, values?: Record<string, string>): FormState {
  if (!(err instanceof ApiError)) throw err
  return { error: err.status === 403 ? "Your role can't do this. Ask an owner or pharmacist." : err.message, values }
}

// Medicine ids come from the page the user is on; the path is always the current pharmacy's, and the
// backend answers 404 for a medicine that isn't in it.

/** Regenerates every medicine's forecast through the ML service; can take a while. */
export async function refreshForecasts(): Promise<ActionResult> {
  let result: { refreshed: number; failed: number }
  try {
    result = await api(`${await pharmacyPath()}/replenishment/refresh-forecasts`, { method: "POST" })
  } catch (err) {
    return { error: failure(err)?.error }
  }
  refresh()
  return { message: `${result.refreshed} refreshed, ${result.failed} failed` }
}

/** Adds the quantity to the newest draft order for that supplier (or creates one). Nothing is sent. */
export async function acceptSuggestion(medicineId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { quantity: text(form, "quantity"), supplierId: text(form, "supplierId") }
  try {
    await api(`${await pharmacyPath()}/replenishment/accept`, {
      method: "POST",
      body: JSON.stringify({
        items: [{ medicineId, quantity: Number(values.quantity) }],
        supplierId: values.supplierId || undefined,
      }),
    })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

export async function dismissSuggestion(medicineId: string): Promise<FormState> {
  try {
    await api(`${await pharmacyPath()}/replenishment/${medicineId}/dismiss`, { method: "POST" })
  } catch (err) {
    return failure(err)
  }
  refresh()
  return { ok: true }
}

export async function restoreSuggestion(medicineId: string): Promise<ActionResult> {
  try {
    await api(`${await pharmacyPath()}/replenishment/${medicineId}/dismiss`, { method: "DELETE" })
  } catch (err) {
    return { error: failure(err)?.error }
  }
  refresh()
  return {}
}
