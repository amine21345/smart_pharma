"use server"

import { ApiError, api } from "@/lib/api"
import { pharmacyPath } from "@/lib/inventory"

/** One line ml-service read off a supplier invoice. `confidence` is 0–1 per field (OCR score × how the field was found). */
export type InvoiceLine = {
  name?: string
  gtin?: string
  batch?: string
  expiry?: string
  quantity?: number
  unitCost?: number
  confidence?: Partial<Record<"name" | "gtin" | "batch" | "expiry" | "quantity" | "unitCost", number>>
  raw: string
}

/**
 * Supplier invoice (PDF or photo, field `file`) -> candidate lines, read by ml-service through the
 * backend. Changes nothing: the lines only prefill the Receive delivery dialog.
 */
export async function readInvoice(orderId: string, form: FormData): Promise<{ lines: InvoiceLine[]; warnings: string[] } | { error: string }> {
  try {
    return await api(`${await pharmacyPath()}/purchase-orders/${orderId}/invoice-extract`, { method: "POST", body: form })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err // includes the /login redirect
    return { error: err.status === 403 ? "Your role can't do this. Ask an owner or pharmacist." : err.message }
  }
}
