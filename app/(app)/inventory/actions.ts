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
    shelfLifeDays: text(form, "shelfLifeDays"),
    sellingPrice: text(form, "sellingPrice"),
    taxRate: text(form, "taxRate"),
    gtin: text(form, "gtin"),
    prescriptionRequired: form.get("prescriptionRequired") === "on" ? "true" : "",
    packSize: text(form, "packSize"),
    sellBy: text(form, "sellBy"),
  }
}

/**
 * Empty optional fields: omitted on create, null on update (so they can be cleared).
 * Price and tax are sent only when the form shows them (not to staff, who can't set prices).
 */
function medicineBody(v: ReturnType<typeof medicineValues>, empty: undefined | null, priced: boolean) {
  return {
    ...(priced && { sellingPrice: num(v.sellingPrice) ?? empty, taxRate: num(v.taxRate) }),
    gtin: v.gtin || empty,
    prescriptionRequired: v.prescriptionRequired === "true",
    packSize: num(v.packSize),
    sellBy: v.sellBy || undefined,
    name: v.name,
    genericName: v.genericName || empty,
    atcCode: v.atcCode || empty, // the backend rejects "" as an ATC code
    form: v.form || empty,
    strength: v.strength || empty,
    minStock: num(v.minStock),
    leadTimeDays: num(v.leadTimeDays),
    safetyStock: num(v.safetyStock) ?? empty, // empty = auto
    shelfLifeDays: num(v.shelfLifeDays),
  }
}

// Ids come from the page the user is on. The backend re-checks that the medicine or batch belongs
// to the current pharmacy (404 otherwise) and that the user's role is allowed (403).

export async function createMedicine(_: FormState, form: FormData): Promise<FormState> {
  const values = medicineValues(form)
  let id: string
  try {
    const path = `${await pharmacyPath()}/medicines`
    id = (await api<{ id: string }>(path, { method: "POST", body: JSON.stringify(medicineBody(values, undefined, form.has("sellingPrice"))) })).id
  } catch (err) {
    return failure(err, values)
  }
  redirect(`/inventory/${id}`) // next step is receiving stock for it
}

export async function updateMedicine(id: string, _: FormState, form: FormData): Promise<FormState> {
  const values = medicineValues(form)
  try {
    await api(`${await pharmacyPath()}/medicines/${id}`, { method: "PATCH", body: JSON.stringify(medicineBody(values, null, form.has("sellingPrice"))) })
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
    location: text(form, "location"),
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
        location: values.location || undefined,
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

/** Owner/pharmacist: a loss with a category. */
export async function writeOffBatch(batchId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { quantity: text(form, "quantity"), category: text(form, "category"), note: text(form, "note") }
  try {
    await api(`${await pharmacyPath()}/batches/${batchId}/write-off`, {
      method: "POST",
      body: JSON.stringify({ quantity: num(values.quantity), category: values.category, note: values.note || undefined }),
    })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

/** Owner/pharmacist: recall (with the notice reference) or, when `lift`, end the recall. */
export async function recallBatch(batchId: string, lift: boolean, _: FormState, form: FormData): Promise<FormState> {
  const values = { note: text(form, "note") }
  try {
    await api(`${await pharmacyPath()}/batches/${batchId}/recall`, {
      method: lift ? "DELETE" : "POST",
      body: lift ? undefined : JSON.stringify({ note: values.note }),
    })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

export async function setBatchLocation(batchId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { location: text(form, "location") }
  try {
    await api(`${await pharmacyPath()}/batches/${batchId}`, {
      method: "PATCH",
      body: JSON.stringify({ location: values.location || null }),
    })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

/** Owner/pharmacist: every expired batch with stock to 0 (`expire` movements). */
export async function writeOffExpired(): Promise<FormState> {
  try {
    await api(`${await pharmacyPath()}/write-off-expired`, { method: "POST", body: "{}" })
  } catch (err) {
    return failure(err)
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

const MAX_ERRORS_SHOWN = 10

/** Bulk price update. One step: the backend checks the whole file and changes nothing if any row is wrong. */
export async function importPrices(_: FormState, form: FormData): Promise<FormState> {
  const file = form.get("file")
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file." }
  const body = new FormData()
  body.set("file", file)
  try {
    await api(`${await pharmacyPath()}/medicines/prices/import?dryRun=false`, { method: "POST", body })
  } catch (err) {
    const rows = (err instanceof ApiError && (err.body as { errors?: { row: number; message: string }[] })?.errors) || []
    if (rows.length === 0) return failure(err)
    const shown = rows.slice(0, MAX_ERRORS_SHOWN).map((e) => `Row ${e.row}: ${e.message}`)
    if (rows.length > MAX_ERRORS_SHOWN) shown.push(`…and ${rows.length - MAX_ERRORS_SHOWN} more`)
    return { error: [`No price was changed. Fix ${rows.length} row(s) and upload again:`, ...shown].join("\n") }
  }
  refresh()
  return { ok: true }
}
