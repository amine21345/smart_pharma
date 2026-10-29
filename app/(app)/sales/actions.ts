"use server"

import { refresh } from "next/cache"
import type { FormState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import { pharmacyPath } from "@/lib/inventory"

const MAX_ERRORS_SHOWN = 10

function failure(err: unknown): FormState {
  if (!(err instanceof ApiError)) throw err
  return { error: err.status === 403 ? "Your role can't do this. Ask an owner." : err.message }
}

/** The sale form posts one `medicineId` + `quantity` pair per line. */
export async function createSale(_: FormState, form: FormData): Promise<FormState> {
  const ids = form.getAll("medicineId").map(String)
  const quantities = form.getAll("quantity").map(Number)
  const items = ids.map((medicineId, i) => ({ medicineId, quantity: quantities[i] })).filter((l) => l.medicineId)
  if (items.length === 0) return { error: "Add at least one medicine." }
  try {
    await api(`${await pharmacyPath()}/sales`, { method: "POST", body: JSON.stringify({ items }) })
  } catch (err) {
    return failure(err)
  }
  refresh()
  return { ok: true }
}

export async function voidSale(saleId: string): Promise<FormState> {
  try {
    await api(`${await pharmacyPath()}/sales/${saleId}/void`, { method: "POST" })
  } catch (err) {
    return failure(err)
  }
  refresh()
  return { ok: true }
}

/**
 * One step: the backend validates the whole file and imports nothing if any row is wrong,
 * so the user fixes the file and uploads again. Errors come back per row.
 */
export async function importSales(_: FormState, form: FormData): Promise<FormState> {
  const file = form.get("file")
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file." }
  const body = new FormData()
  body.set("file", file)
  try {
    await api(`${await pharmacyPath()}/sales/import?dryRun=false`, { method: "POST", body })
  } catch (err) {
    const rows = (err instanceof ApiError && (err.body as { errors?: { row: number; message: string }[] })?.errors) || []
    if (rows.length === 0) return failure(err)
    const shown = rows.slice(0, MAX_ERRORS_SHOWN).map((e) => `Row ${e.row}: ${e.message}`)
    if (rows.length > MAX_ERRORS_SHOWN) shown.push(`…and ${rows.length - MAX_ERRORS_SHOWN} more`)
    return { error: [`Nothing was imported. Fix ${rows.length} row(s) and upload again:`, ...shown].join("\n") }
  }
  refresh()
  return { ok: true }
}
