"use server"

import { refresh } from "next/cache"
import { redirect } from "next/navigation"
import type { ActionResult } from "@/components/action-button"
import type { FormState as DialogState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import { getCurrentPharmacy, getMe } from "@/lib/auth"
import { clearSession, setSelectedPharmacyId, setSession } from "@/lib/session"

export type FormState = { error?: string; values?: Record<string, string> } | undefined

const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim()

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const email = field(form, "email")
  try {
    const { accessToken } = await api<{ accessToken: string }>("/auth/login", {
      method: "POST",
      auth: false,
      body: JSON.stringify({ email, password: String(form.get("password") ?? "") }),
    })
    await setSession(accessToken)
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.status === 401 ? "Wrong email or password." : err.message, values: { email } }
  }
  redirect("/")
}

export async function register(_: FormState, form: FormData): Promise<FormState> {
  const values = {
    fullName: field(form, "fullName"),
    email: field(form, "email"),
    pharmacyName: field(form, "pharmacyName"),
    pharmacyAddress: field(form, "pharmacyAddress"),
  }
  try {
    const { accessToken, pharmacy } = await api<{ accessToken: string; pharmacy: { id: string } }>(
      "/auth/register",
      {
        method: "POST",
        auth: false,
        body: JSON.stringify({
          ...values,
          pharmacyAddress: values.pharmacyAddress || undefined,
          password: String(form.get("password") ?? ""),
        }),
      }
    )
    await setSession(accessToken)
    await setSelectedPharmacyId(pharmacy.id)
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.status === 409 ? "An account with this email already exists." : err.message, values }
  }
  redirect("/")
}

export async function logout() {
  await clearSession()
  redirect("/login")
}

export async function selectPharmacy(form: FormData) {
  const id = field(form, "pharmacyId")
  const { pharmacies } = await getMe() // re-check on the server: only the user's own pharmacies
  if (pharmacies.some((p) => p.id === id)) await setSelectedPharmacyId(id)
}

/** Owner only; the backend returns 403 for other roles. */
export async function updatePharmacy(_: DialogState, form: FormData): Promise<DialogState> {
  const values = {
    name: field(form, "name"),
    address: field(form, "address"),
    expiryWarningDays: field(form, "expiryWarningDays"),
    currency: field(form, "currency").toUpperCase(),
    timezone: field(form, "timezone"),
    taxId: field(form, "taxId"),
    receiptFooter: field(form, "receiptFooter"),
    paymentMethods: field(form, "paymentMethods"),
    maxStaffDiscountPercent: field(form, "maxStaffDiscountPercent"),
    safetyStockFromRange: form.get("safetyStockFromRange") === "on" ? "true" : "",
  }
  try {
    await api(`/pharmacies/${(await getCurrentPharmacy()).id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: values.name,
        address: values.address || null,
        expiryWarningDays: Number(values.expiryWarningDays),
        currency: values.currency,
        timezone: values.timezone,
        taxId: values.taxId || null,
        receiptFooter: values.receiptFooter || null,
        // "cash, card, cheque" -> ["cash", "card", "cheque"]
        paymentMethods: [...new Set(values.paymentMethods.split(",").map((m) => m.trim().toLowerCase()).filter(Boolean))],
        maxStaffDiscountPercent: Number(values.maxStaffDiscountPercent),
        safetyStockFromRange: values.safetyStockFromRange === "true",
      }),
    })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.status === 403 ? "Only an owner can change pharmacy settings." : err.message, values }
  }
  refresh()
  return { ok: true }
}

const ROLE_ERROR = "Your role can't do this. Ask an owner or pharmacist."

/** Owner/pharmacist: runs the "worth checking" rules over the last 90 days. Already-flagged days stay as they are. */
export async function runAnomalyCheck(): Promise<ActionResult> {
  let result: { flagged: number; created: number }
  try {
    result = await api(`/pharmacies/${(await getCurrentPharmacy()).id}/anomalies/detect`, { method: "POST", body: "{}" })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.status === 403 ? ROLE_ERROR : err.message }
  }
  refresh()
  // what this run found, not a live count: resolving flags afterwards doesn't change it
  return { message: result.created ? `Run found ${result.created} new` : "Nothing new" }
}

/** Owner/pharmacist: checked (with a note on what was found) or dismissed. */
export async function resolveAnomaly(id: string, _: DialogState, form: FormData): Promise<DialogState> {
  const values = { status: field(form, "status"), note: field(form, "note") }
  if (values.status === "checked" && !values.note) return { error: "Add a short note on what you found.", values }
  try {
    await api(`/pharmacies/${(await getCurrentPharmacy()).id}/anomalies/${id}/resolve`, {
      method: "POST",
      body: JSON.stringify({ status: values.status, note: values.note || undefined }),
    })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.status === 403 ? ROLE_ERROR : err.message, values }
  }
  refresh()
  return { ok: true }
}

/** Owner: the nightly jobs (forecasts, anomaly check, live accuracy) for this pharmacy, now. */
export async function runNightlyJobs(): Promise<ActionResult> {
  let runs: { status: string }[]
  try {
    runs = await api(`/pharmacies/${(await getCurrentPharmacy()).id}/jobs/run`, { method: "POST" })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.status === 403 ? "Only owners can run the nightly jobs." : err.message }
  }
  refresh()
  const failed = runs.filter((r) => r.status === "failed").length
  return failed ? { error: `${failed} of ${runs.length} failed, see below` } : { message: "All done" }
}

/** The member opened the alerts: the critical ones they were shown stop counting as new. */
export async function markAlertsSeen(keys: string[]) {
  await api(`/pharmacies/${(await getCurrentPharmacy()).id}/notifications/seen`, {
    method: "POST",
    body: JSON.stringify({ keys }),
  })
  refresh()
}

/** Any member, for themselves: the daily email digest (critical alerts + suggestions waiting). */
export async function setEmailDigest(_: DialogState, form: FormData): Promise<DialogState> {
  await api(`/pharmacies/${(await getCurrentPharmacy()).id}/email-digest`, {
    method: "PUT",
    body: JSON.stringify({ emailDigest: form.get("emailDigest") === "on" }),
  })
  refresh()
  return { ok: true }
}

/** Any member: the receipt as HTML to the typed address. The backend audits the send, not the address. */
export async function emailReceipt(saleId: string, _: DialogState, form: FormData): Promise<DialogState> {
  const values = { to: field(form, "to") }
  try {
    await api(`/pharmacies/${(await getCurrentPharmacy()).id}/sales/${saleId}/email`, {
      method: "POST",
      body: JSON.stringify(values),
    })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.message, values }
  }
  return { ok: true }
}
