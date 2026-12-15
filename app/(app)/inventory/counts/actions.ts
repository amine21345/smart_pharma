"use server"

import { refresh } from "next/cache"
import { redirect } from "next/navigation"
import type { FormState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import { pharmacyPath } from "@/lib/inventory"

function failure(err: unknown, values?: Record<string, string>): FormState {
  if (!(err instanceof ApiError)) throw err
  const error = err.status === 403 ? "Only an owner or pharmacist can do this." : err.message
  return { error, values }
}

/** Owner/pharmacist. Opens the counting screen of the new count. */
export async function createCount(_: FormState, form: FormData): Promise<FormState> {
  const values = {
    scope: String(form.get("scope") ?? "full"),
    location: String(form.get("location") ?? "").trim(),
    note: String(form.get("note") ?? "").trim(),
  }
  const medicineIds = form.getAll("medicineIds").map(String)
  let id: string
  try {
    ;({ id } = await api<{ id: string }>(`${await pharmacyPath()}/stock-counts`, {
      method: "POST",
      body: JSON.stringify({
        scope: values.scope,
        ...(values.scope === "location" && { location: values.location }),
        ...(values.scope === "medicines" && { medicineIds }),
        note: values.note || undefined,
      }),
    }))
  } catch (err) {
    return failure(err, values)
  }
  redirect(`/inventory/counts/${id}`)
}

/** Any member. `counted` empty = clear the line for a recount. */
export async function countLine(countId: string, lineId: string, counted: string): Promise<{ error?: string }> {
  try {
    await api(`${await pharmacyPath()}/stock-counts/${countId}/lines/${lineId}`, {
      method: "PUT",
      body: JSON.stringify({ counted: counted === "" ? null : Number(counted) }),
    })
  } catch (err) {
    return { error: failure(err)?.error }
  }
  refresh()
  return {}
}

export async function closeCount(countId: string, action: "approve" | "cancel"): Promise<FormState> {
  try {
    await api(`${await pharmacyPath()}/stock-counts/${countId}/${action}`, { method: "POST" })
  } catch (err) {
    return failure(err)
  }
  refresh()
  return { ok: true }
}
