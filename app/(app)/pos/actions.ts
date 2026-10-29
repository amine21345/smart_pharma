"use server"

import { refresh } from "next/cache"
import type { FormState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import { pharmacyPath } from "@/lib/inventory"
import type { Discount } from "@/lib/pricing"

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim()

function failure(err: unknown, values?: Record<string, string>): FormState {
  if (!(err instanceof ApiError)) throw err
  return { error: err.message, values }
}

export async function openTill(_: FormState, form: FormData): Promise<FormState> {
  const values = { openingFloat: text(form, "openingFloat") }
  try {
    await api(`${await pharmacyPath()}/cash-sessions`, {
      method: "POST",
      body: JSON.stringify({ openingFloat: Number(values.openingFloat || 0) }),
    })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

export async function closeTill(sessionId: string, _: FormState, form: FormData): Promise<FormState> {
  const values = { countedCash: text(form, "countedCash"), note: text(form, "note") }
  try {
    await api(`${await pharmacyPath()}/cash-sessions/${sessionId}/close`, {
      method: "POST",
      body: JSON.stringify({ countedCash: Number(values.countedCash), note: values.note || undefined }),
    })
  } catch (err) {
    return failure(err, values)
  }
  refresh()
  return { ok: true }
}

export type Checkout = {
  items: { medicineId: string; quantity: number; discount?: Discount }[]
  discount?: Discount
  payments: { method: string; amount: number }[]
  prescriptionRef?: string
}

/** The backend re-prices everything and checks stock, payments = total, the till and the discount limit. */
export async function checkout(payload: Checkout): Promise<{ saleId?: string; receiptNumber?: number; error?: string }> {
  try {
    const sale = await api<{ id: string; receiptNumber: number }>(`${await pharmacyPath()}/sales`, {
      method: "POST",
      body: JSON.stringify(payload),
    })
    refresh()
    return { saleId: sale.id, receiptNumber: sale.receiptNumber }
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.message }
  }
}
