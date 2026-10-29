"use server"

import { refresh } from "next/cache"
import { redirect } from "next/navigation"
import type { FormState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import type { ForecastError, ForecastResult } from "@/lib/forecast"
import { pharmacyPath } from "@/lib/inventory"

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim()
const num = (s: string) => (s === "" ? undefined : Number(s))

function failure(err: unknown, values?: Record<string, string>): FormState {
  if (!(err instanceof ApiError)) throw err
  const error = err.status === 403 ? "Your role can't do this. Ask an owner or pharmacist." : err.message
  return { error, values }
}

function medicineValues(form: FormData) {
  return {
    name: text(form, "name"),
    genericName: text(form, "genericName"),
    atcCode: text(form, "atcCode").toUpperCase(),
    form: text(form, "form"),
    strength: text(form, "strength"),
    minStock: text(form, "minStock"),
    leadTimeDays: text(form, "leadTimeDays"),
    safetyStock: text(form, "safetyStock"),
  }
}

/** Empty optional fields: omitted on create, null on update (so they can be cleared). */
function medicineBody(v: ReturnType<typeof medicineValues>, empty: undefined | null) {
  return {
    name: v.name,
    genericName: v.genericName || empty,
    atcCode: v.atcCode || empty, // the backend rejects "" as an ATC code
    form: v.form || empty,
    strength: v.strength || empty,
    minStock: num(v.minStock),
    leadTimeDays: num(v.leadTimeDays),
    safetyStock: num(v.safetyStock) ?? empty, // empty = auto
  }
}

// Ids come from the page the user is on. The backend re-checks that the medicine or batch belongs
// to the current pharmacy (404 otherwise) and that the user's role is allowed (403).

export async function createMedicine(_: FormState, form: FormData): Promise<FormState> {
  const values = medicineValues(form)
  let id: string
  try {
    const path = `${await pharmacyPath()}/medicines`
    id = (await api<{ id: string }>(path, { method: "POST", body: JSON.stringify(medicineBody(values, undefined)) })).id
  } catch (err) {
    return failure(err, values)
  }
  redirect(`/inventory/${id}`) // next step is receiving stock for it
}

export async function updateMedicine(id: string, _: FormState, form: FormData): Promise<FormState> {
  const values = medicineValues(form)
  try {
    await api(`${await pharmacyPath()}/medicines/${id}`, { method: "PATCH", body: JSON.stringify(medicineBody(values, null)) })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

export async function deleteMedicine(id: string): Promise<FormState> {
  try {
    await api(`${await pharmacyPath()}/medicines/${id}`, { method: "DELETE" })
  } catch (err) {
    return failure(err)
  }
  redirect("/inventory")
}

export async function receiveStock(medicineId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = {
    batchNumber: text(form, "batchNumber"),
    expiryDate: text(form, "expiryDate"),
    quantity: text(form, "quantity"),
    unitCost: text(form, "unitCost"),
    reason: text(form, "reason"),
  }
  try {
    await api(`${await pharmacyPath()}/medicines/${medicineId}/batches`, {
      method: "POST",
      body: JSON.stringify({
        batchNumber: values.batchNumber,
        expiryDate: values.expiryDate,
        quantity: num(values.quantity),
        unitCost: num(values.unitCost),
        reason: values.reason || undefined,
      }),
    })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

export async function changeBatch(
  batchId: string,
  kind: "adjust" | "return",
  _: FormState,
  form: FormData
): Promise<FormState> {
  const values = { quantity: text(form, "quantity"), reason: text(form, "reason") }
  try {
    await api(`${await pharmacyPath()}/batches/${batchId}/${kind}`, {
      method: "POST",
      body: JSON.stringify({ quantity: num(values.quantity), reason: values.reason || undefined }),
    })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

const FORECAST_ERRORS: Record<ForecastError, string> = {
  not_enough_history: "Not enough sales history yet: a forecast needs at least 7 days of sales.",
  unavailable: "The forecast service is unavailable right now. Showing the last saved forecast, if any.",
}

/** Regenerate. The backend always answers 200; a failed run keeps the previous forecast (`stale`). */
export async function regenerateForecast(medicineId: string): Promise<FormState> {
  let result: ForecastResult
  try {
    result = await api<ForecastResult>(`${await pharmacyPath()}/medicines/${medicineId}/forecast`, { method: "POST" })
  } catch (err) {
    return failure(err)
  }
  refresh()
  return result.error ? { error: FORECAST_ERRORS[result.error] } : { ok: true }
}
