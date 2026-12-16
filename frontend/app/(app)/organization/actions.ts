"use server"

import { refresh } from "next/cache"
import type { FormState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import { pharmacyPath } from "@/lib/inventory"

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim()

function failure(err: unknown, values?: Record<string, string>): FormState {
  if (!(err instanceof ApiError)) throw err
  return { error: err.status === 403 ? (err.message === "Forbidden" ? "You can't do this here." : err.message) : err.message, values }
}

/** One API write, then refresh. The backend checks every id against the caller's org and pharmacy roles. */
async function write(path: string, init: RequestInit, values?: Record<string, string>): Promise<FormState> {
  try {
    await api(path, init)
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

// Organization (org_admin unless said otherwise)

/** Any user; they become its org_admin. */
export async function createOrganization(_: FormState, form: FormData): Promise<FormState> {
  const values = { name: text(form, "name") }
  return write("/organizations", { method: "POST", body: JSON.stringify(values) }, values)
}

/** Only pharmacies you own, and that are in no organization yet. */
export async function attachPharmacy(orgId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { pharmacyId: text(form, "pharmacyId") }
  return write(`/organizations/${orgId}/pharmacies`, { method: "POST", body: JSON.stringify(values) }, values)
}

export async function detachPharmacy(orgId: string, pharmacyId: string): Promise<FormState> {
  return write(`/organizations/${orgId}/pharmacies/${pharmacyId}`, { method: "DELETE" })
}

/** The user must already have registered. */
export async function addOrgMember(orgId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { email: text(form, "email"), role: text(form, "role") }
  return write(`/organizations/${orgId}/members`, { method: "POST", body: JSON.stringify(values) }, values)
}

export async function removeOrgMember(orgId: string, userId: string): Promise<FormState> {
  return write(`/organizations/${orgId}/members/${userId}`, { method: "DELETE" })
}

/** Ticked drafts (name="order", one per draft) become one group order held by the lead pharmacy. */
export async function createGroupOrder(orgId: string, _: FormState, form: FormData): Promise<FormState> {
  const purchaseOrderIds = form.getAll("order").map(String)
  const values = { leadPharmacyId: text(form, "leadPharmacyId") }
  if (purchaseOrderIds.length < 2) return { error: "Tick the drafts of at least two orders to combine.", values }
  return write(`/organizations/${orgId}/group-orders`, { method: "POST", body: JSON.stringify({ ...values, purchaseOrderIds }) }, values)
}

// Transfers (current pharmacy; owner/pharmacist). Ship = sending side, receive = receiving side.

export async function requestTransfer(fromPharmacyId: string, medicineId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { quantity: text(form, "quantity"), note: text(form, "note") }
  const body = { fromPharmacyId, medicineId, quantity: Number(values.quantity), note: values.note || undefined }
  return write(`${await pharmacyPath()}/transfers`, { method: "POST", body: JSON.stringify(body) }, values)
}

export async function shipTransfer(id: string): Promise<FormState> {
  return write(`${await pharmacyPath()}/transfers/${id}/ship`, { method: "POST", body: "{}" })
}

export async function receiveTransfer(id: string): Promise<FormState> {
  return write(`${await pharmacyPath()}/transfers/${id}/receive`, { method: "POST" })
}

export async function cancelTransfer(id: string): Promise<FormState> {
  return write(`${await pharmacyPath()}/transfers/${id}/cancel`, { method: "POST" })
}
