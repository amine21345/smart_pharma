"use server"

import { refresh } from "next/cache"
import { redirect } from "next/navigation"
import type { FormState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import { pharmacyPath } from "@/lib/inventory"

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim()
const num = (s: string) => (s === "" ? undefined : Number(s))

function failure(err: unknown, values?: Record<string, string>): FormState {
  if (!(err instanceof ApiError)) throw err
  const error = err.status === 403 ? "Your role can't do this. Ask an owner or pharmacist." : err.message
  return { error, values }
}

/** Runs one API write against the current pharmacy, then refreshes the page. */
async function write(path: string, init: RequestInit, values?: Record<string, string>): Promise<FormState> {
  try {
    await api(`${await pharmacyPath()}${path}`, init)
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

// Ids come from the page the user is on. Every path is the current pharmacy's, and the backend answers
// 404 for an order, item or supplier outside it, 409 for the wrong order status.

// Suppliers (owner, pharmacist)

function supplierBody(form: FormData) {
  const values = { name: text(form, "name"), phone: text(form, "phone"), email: text(form, "email") }
  return { values, body: JSON.stringify({ name: values.name, phone: values.phone || null, email: values.email || null }) }
}

export async function createSupplier(_: FormState, form: FormData): Promise<FormState> {
  const { values, body } = supplierBody(form)
  return write("/suppliers", { method: "POST", body }, values)
}

export async function updateSupplier(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { values, body } = supplierBody(form)
  return write(`/suppliers/${id}`, { method: "PATCH", body }, values)
}

/** 409 when a purchase order uses it; the backend's message says so. */
export async function deleteSupplier(id: string): Promise<FormState> {
  return write(`/suppliers/${id}`, { method: "DELETE" })
}

// Supplier catalog (owner, pharmacist). Price per unit, quantities in units.

function productBody(form: FormData) {
  const values = {
    medicineId: text(form, "medicineId"),
    unitPrice: text(form, "unitPrice"),
    leadTimeDays: text(form, "leadTimeDays"),
    minOrderQuantity: text(form, "minOrderQuantity"),
    packSize: text(form, "packSize"),
    active: form.get("active") === "on" ? "true" : "",
  }
  const body = {
    unitPrice: num(values.unitPrice),
    leadTimeDays: num(values.leadTimeDays),
    minOrderQuantity: num(values.minOrderQuantity),
    packSize: num(values.packSize),
    active: values.active === "true",
  }
  return { values, body }
}

export async function createSupplierProduct(supplierId: string, _: FormState, form: FormData): Promise<FormState> {
  const { values, body } = productBody(form)
  return write(`/suppliers/${supplierId}/products`, { method: "POST", body: JSON.stringify({ ...body, medicineId: values.medicineId }) }, values)
}

export async function updateSupplierProduct(supplierId: string, id: string, _: FormState, form: FormData): Promise<FormState> {
  const { values, body } = productBody(form)
  return write(`/suppliers/${supplierId}/products/${id}`, { method: "PATCH", body: JSON.stringify(body) }, values)
}

export async function deleteSupplierProduct(supplierId: string, id: string): Promise<FormState> {
  return write(`/suppliers/${supplierId}/products/${id}`, { method: "DELETE" })
}

// Draft orders (any member)

export async function updateOrder(id: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { supplierId: text(form, "supplierId"), note: text(form, "note") }
  const body = JSON.stringify({ supplierId: values.supplierId || null, note: values.note || null })
  return write(`/purchase-orders/${id}`, { method: "PATCH", body }, values)
}

export async function updateItem(orderId: string, itemId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { quantity: text(form, "quantity"), unitCost: text(form, "unitCost") }
  const body = JSON.stringify({ quantity: num(values.quantity), unitCost: num(values.unitCost) ?? null })
  return write(`/purchase-orders/${orderId}/items/${itemId}`, { method: "PATCH", body }, values)
}

export async function removeItem(orderId: string, itemId: string): Promise<FormState> {
  return write(`/purchase-orders/${orderId}/items/${itemId}`, { method: "DELETE" })
}

export async function deleteOrder(id: string): Promise<FormState> {
  try {
    await api(`${await pharmacyPath()}/purchase-orders/${id}`, { method: "DELETE" })
  } catch (err) {
    return failure(err)
  }
  redirect("/purchase-orders")
}

/** Owner, pharmacist. Draft with at least one item. */
export async function sendOrder(id: string): Promise<FormState> {
  return write(`/purchase-orders/${id}/send`, { method: "POST" })
}

/**
 * One set of batch fields per item, named `field:itemId` so a failed submit can refill them. The
 * backend checks every item is there exactly once and books them all in one transaction (or none).
 */
export async function receiveOrder(id: string, itemIds: string[], _: FormState, form: FormData): Promise<FormState> {
  const values = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v).trim()]))
  const items = itemIds.map((itemId) => ({
    itemId,
    batchNumber: values[`batchNumber:${itemId}`],
    expiryDate: values[`expiryDate:${itemId}`],
    quantity: Number(values[`quantity:${itemId}`]),
    unitCost: num(values[`unitCost:${itemId}`] ?? ""),
  }))
  return write(`/purchase-orders/${id}/receive`, { method: "POST", body: JSON.stringify({ items }) }, values)
}
