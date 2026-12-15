"use client"

import { useState } from "react"
import { receiveOrder } from "@/app/(app)/purchase-orders/actions"
import { FormDialog } from "@/components/form-dialog"
import { fillFromScan } from "@/components/inventory/stock-dialogs"
import { type ScanResult, ScanField, setField } from "@/components/scan-input"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { type DeliveryRow, parseDeliveryCsv } from "@/lib/delivery-csv"
import { sameGtin, scanGtin } from "@/lib/gs1"
import { formatQty } from "@/lib/stock"

type Item = { id: string; medicineName: string; quantity: number; unitCost: number | string | null; gtin: string | null }

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ")

/**
 * Receive a sent order from scans or the supplier's delivery file (CSV). Both only prefill the
 * fields; every line has a required "checked" box, and the booking is the same `receiveOrder`
 * (all lines in one transaction) as the manual Receive dialog.
 */
export function ReceiveDeliveryDialog({ orderId, items, today }: { orderId: string; items: Item[]; today: string }) {
  return (
    <FormDialog
      trigger="Scan or import delivery"
      triggerVariant="outline"
      title="Receive delivery"
      description="Scan each pack or load the supplier's delivery file, then check every line against the packs. Nothing changes in stock until you press Receive; all lines are booked together, or none."
      submitLabel="Receive"
      action={receiveOrder.bind(
        null,
        orderId,
        items.map((i) => i.id)
      )}
    >
      {({ id, values }) => <DeliveryFields id={id} values={values} items={items} today={today} />}
    </FormDialog>
  )
}

function DeliveryFields({ id, values: v, items, today }: { id: string; values?: Record<string, string>; items: Item[]; today: string }) {
  const [notes, setNotes] = useState<string[]>([])
  const byGtin = (gtin: string) => items.find((i) => sameGtin(i.gtin, gtin))

  function onScan(raw: string, form: HTMLFormElement): ScanResult {
    const gtin = scanGtin(raw)
    const item = byGtin(gtin)
    if (!item) return { error: `No line of this order has the barcode ${gtin}.` }
    const r = fillFromScan(raw, form, item.gtin, today, `:${item.id}`)
    return "ok" in r ? { ok: `${item.medicineName}: ${r.ok}` } : { error: `${item.medicineName}: ${r.error}` }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    const form = e.target.form
    if (!file || !form) return
    let rows: DeliveryRow[]
    try {
      rows = parseDeliveryCsv(await file.text())
    } catch (err) {
      return setNotes([err instanceof Error ? err.message : "Couldn't read this file."])
    }
    const filled = new Set<string>()
    const out: string[] = []
    rows.forEach((r, n) => {
      const item = (r.gtin && byGtin(r.gtin)) || (r.name && items.find((i) => norm(i.medicineName) === norm(r.name)))
      const label = r.name || r.gtin || `Line ${n + 2}`
      if (!item) return out.push(`${label}: not on this order, left out.`)
      // ponytail: the receive endpoint books one batch per order line; a split delivery's second batch goes in from the medicine page
      if (filled.has(item.id)) return out.push(`${label}: a second batch for ${item.medicineName}, not filled. Receive it from the medicine page.`)
      filled.add(item.id)
      const k = `:${item.id}`
      setField(form, `batchNumber${k}`, r.batch)
      setField(form, `expiryDate${k}`, r.expiry)
      setField(form, `quantity${k}`, r.quantity)
      setField(form, `unitCost${k}`, r.unitCost)
    })
    const missing = items.filter((i) => !filled.has(i.id))
    if (missing.length) out.push(`Not in the file: ${missing.map((i) => i.medicineName).join(", ")}. Fill them in by hand.`)
    setNotes([`${filled.size} of ${items.length} lines filled from ${file.name}. Check each one, then tick it.`, ...out])
  }

  return (
    <>
      <ScanField id={id} onScan={onScan} description="Finds the order line by GTIN, fills batch and expiry." />
      <Field>
        <FieldLabel htmlFor={`${id}-file`}>Delivery file (CSV, optional)</FieldLabel>
        {/* no `name`: the file is read here in the browser, never sent */}
        <Input id={`${id}-file`} type="file" accept=".csv,text/csv" onChange={onFile} />
        <p className="text-xs text-muted-foreground">
          First line = column names: gtin (or barcode), name, batch, expiry, quantity, unit cost. Matched on GTIN, then on the exact name.
        </p>
        {notes.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </Field>
      <div className="-mx-1 flex max-h-[50vh] flex-col gap-6 overflow-y-auto px-1">
        {items.map((item) => {
          const f = (name: string) => `${name}:${item.id}` // same field names as the manual Receive dialog
          const fid = (name: string) => `${id}-${name}-${item.id}`
          return (
            <fieldset key={item.id}>
              <legend className="mb-3 font-medium">
                {item.medicineName} <span className="font-normal text-muted-foreground">· {formatQty(item.quantity)} ordered</span>
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={fid("batchNumber")}>Batch number</FieldLabel>
                  <Input id={fid("batchNumber")} name={f("batchNumber")} required maxLength={50} defaultValue={v?.[f("batchNumber")]} />
                </Field>
                <Field>
                  <FieldLabel htmlFor={fid("expiryDate")}>Expiry date</FieldLabel>
                  <Input id={fid("expiryDate")} name={f("expiryDate")} type="date" required min={today} defaultValue={v?.[f("expiryDate")]} />
                </Field>
                <Field>
                  <FieldLabel htmlFor={fid("quantity")}>Quantity received</FieldLabel>
                  <Input
                    id={fid("quantity")}
                    name={f("quantity")}
                    type="number"
                    required
                    min={0.01}
                    step={0.01}
                    defaultValue={v?.[f("quantity")] ?? item.quantity}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={fid("unitCost")}>Unit cost (optional)</FieldLabel>
                  <Input
                    id={fid("unitCost")}
                    name={f("unitCost")}
                    type="number"
                    min={0}
                    step={0.01}
                    defaultValue={v?.[f("unitCost")] ?? (item.unitCost == null ? "" : String(item.unitCost))}
                  />
                </Field>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" name={f("checked")} required defaultChecked={v?.[f("checked")] === "on"} className="size-4" />
                Checked against the packs
              </label>
            </fieldset>
          )
        })}
      </div>
    </>
  )
}
