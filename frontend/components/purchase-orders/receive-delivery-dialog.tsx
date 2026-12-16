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
import { type InvoiceLine, readInvoice } from "@/lib/invoice"
import { formatQty } from "@/lib/stock"
import { cn } from "@/lib/utils"

// deliverTo: a group order's line pharmacy, shown apart so medicineName stays matchable against file names
type Item = { id: string; medicineName: string; quantity: number; unitCost: number | string | null; gtin: string | null; deliverTo?: string | null }
type Row = DeliveryRow & { confidence?: InvoiceLine["confidence"] }

// Spaces ignored entirely: OCR often drops the one in "Amoxicilline 1g".
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "")
const LOW_CONFIDENCE = 0.8
const MAX_INVOICE_BYTES = 10 * 1024 * 1024 // = the backend's limit
const FIELDS = [
  ["batchNumber", "batch"],
  ["expiryDate", "expiry"],
  ["quantity", "quantity"],
  ["unitCost", "unitCost"],
] as const

const fromInvoice = (l: InvoiceLine): Row => ({
  gtin: l.gtin ?? "",
  name: l.name ?? "",
  batch: l.batch ?? "",
  expiry: l.expiry ?? "",
  quantity: l.quantity == null ? "" : String(l.quantity),
  unitCost: l.unitCost == null ? "" : String(l.unitCost),
  confidence: l.confidence,
})

/**
 * Receive a sent order from scans, the supplier's delivery file (CSV) or its invoice (PDF/photo, read
 * by ml-service). All of them only prefill the fields; every line has a required "checked" box, and the
 * booking is the same `receiveOrder` (all lines in one transaction) as the manual Receive dialog.
 */
export function ReceiveDeliveryDialog({ orderId, items, today }: { orderId: string; items: Item[]; today: string }) {
  return (
    <FormDialog
      trigger="Scan or import delivery"
      size="lg"
      triggerVariant="outline"
      title="Receive delivery"
      description="Scan each pack, load the supplier's delivery file or read its invoice, then check every line against the packs. Nothing changes in stock until you press Receive; all lines are booked together, or none."
      submitLabel="Receive"
      action={receiveOrder.bind(
        null,
        orderId,
        items.map((i) => i.id)
      )}
    >
      {({ id, values }) => <DeliveryFields id={id} values={values} orderId={orderId} items={items} today={today} />}
    </FormDialog>
  )
}

function DeliveryFields({
  id,
  values: v,
  orderId,
  items,
  today,
}: {
  id: string
  values?: Record<string, string>
  orderId: string
  items: Item[]
  today: string
}) {
  const [notes, setNotes] = useState<string[]>([])
  const [low, setLow] = useState<Set<string>>(new Set()) // field names to check first
  const [reading, setReading] = useState(false)
  const byGtin = (gtin: string) => items.find((i) => sameGtin(i.gtin, gtin))

  function onScan(raw: string, form: HTMLFormElement): ScanResult {
    const gtin = scanGtin(raw)
    const item = byGtin(gtin)
    if (!item) return { error: `No line of this order has the barcode ${gtin}.` }
    const r = fillFromScan(raw, form, item.gtin, today, `:${item.id}`)
    return "ok" in r ? { ok: `${item.medicineName}: ${r.ok}` } : { error: `${item.medicineName}: ${r.error}` }
  }

  /** Same matching for the CSV and the invoice: GTIN, then the medicine name (case and spaces ignored). */
  function fill(form: HTMLFormElement, rows: Row[], source: string, warnings: string[] = []) {
    const filled = new Set<string>()
    const flagged = new Set<string>()
    const out: string[] = []
    rows.forEach((r, n) => {
      const item = (r.gtin && byGtin(r.gtin)) || (r.name && items.find((i) => norm(i.medicineName) === norm(r.name)))
      const label = r.name || r.gtin || `Line ${n + 2}`
      if (!item) return out.push(`${label}: not on this order, left out.`)
      // ponytail: the receive endpoint books one batch per order line; a split delivery's second batch goes in from the medicine page
      if (filled.has(item.id)) return out.push(`${label}: a second batch for ${item.medicineName}, not filled. Receive it from the medicine page.`)
      filled.add(item.id)
      for (const [field, key] of FIELDS) {
        setField(form, `${field}:${item.id}`, r[key])
        if (r[key] && (r.confidence?.[key] ?? 1) < LOW_CONFIDENCE) flagged.add(`${field}:${item.id}`)
      }
      if (r.quantity && Number(r.quantity) !== Number(item.quantity)) flagged.add(`quantity:${item.id}`)
    })
    const missing = items.filter((i) => !filled.has(i.id))
    if (missing.length) out.push(`Not in the file: ${missing.map((i) => i.medicineName).join(", ")}. Fill them in by hand.`)
    if (flagged.size) out.push("Fields marked “check” were read with low confidence or differ from the order: compare them with the packs first.")
    setLow(flagged)
    setNotes([`${filled.size} of ${items.length} lines filled from ${source}. Check each one, then tick it.`, ...warnings, ...out])
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    const form = e.target.form
    if (!file || !form) return
    try {
      fill(form, parseDeliveryCsv(await file.text()), file.name)
    } catch (err) {
      setNotes([err instanceof Error ? err.message : "Couldn't read this file."])
    }
  }

  async function onInvoice(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    const form = e.target.form
    if (!file || !form) return
    if (file.size > MAX_INVOICE_BYTES) return setNotes(["The invoice is over 10 MB."])
    setReading(true)
    setNotes([`Reading ${file.name}… (a photo takes a few seconds)`])
    const body = new FormData()
    body.set("file", file)
    const res = await readInvoice(orderId, body).finally(() => setReading(false))
    if ("error" in res) return setNotes([res.error])
    fill(form, res.lines.map(fromInvoice), file.name, res.warnings)
  }

  const check = (name: string) =>
    low.has(name) && <span className="font-normal text-warning-foreground"> · check</span>
  const flag = (name: string) => cn(low.has(name) && "border-warning bg-warning/10")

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
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-invoice`}>Read invoice (PDF/photo, optional)</FieldLabel>
        {/* no `name`: sent once to be read, never submitted with Receive */}
        <Input id={`${id}-invoice`} type="file" accept="application/pdf,image/jpeg,image/png" onChange={onInvoice} disabled={reading} />
        <p className="text-xs text-muted-foreground">
          The supplier&apos;s invoice, max 10 MB. Lines are read automatically and matched like the CSV; they can be wrong, so check every field.
        </p>
        {notes.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </Field>
      <div className="flex flex-col gap-4">
        {items.map((item) => {
          const f = (name: string) => `${name}:${item.id}` // same field names as the manual Receive dialog
          const fid = (name: string) => `${id}-${name}-${item.id}`
          return (
            <fieldset key={item.id} className="rounded-lg border p-4">
              {/* float + w-full keeps a long, wrapping legend inside the box instead of across its border */}
              <legend className="float-left mb-3 w-full font-medium">
                {item.medicineName}
                {item.deliverTo && <span className="font-normal"> → {item.deliverTo}</span>}{" "}
                <span className="font-normal text-muted-foreground">· {formatQty(item.quantity)} ordered</span>
              </legend>
              <div className="clear-both grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={fid("batchNumber")}>Batch number{check(f("batchNumber"))}</FieldLabel>
                  <Input
                    id={fid("batchNumber")}
                    name={f("batchNumber")}
                    required
                    maxLength={50}
                    defaultValue={v?.[f("batchNumber")]}
                    className={flag(f("batchNumber"))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={fid("expiryDate")}>Expiry date{check(f("expiryDate"))}</FieldLabel>
                  <Input
                    id={fid("expiryDate")}
                    name={f("expiryDate")}
                    type="date"
                    required
                    min={today}
                    defaultValue={v?.[f("expiryDate")]}
                    className={flag(f("expiryDate"))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={fid("quantity")}>Quantity received{check(f("quantity"))}</FieldLabel>
                  <Input
                    id={fid("quantity")}
                    className={flag(f("quantity"))}
                    name={f("quantity")}
                    type="number"
                    required
                    min={0.01}
                    step={0.01}
                    defaultValue={v?.[f("quantity")] ?? item.quantity}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={fid("unitCost")}>Unit cost (optional){check(f("unitCost"))}</FieldLabel>
                  <Input
                    id={fid("unitCost")}
                    className={flag(f("unitCost"))}
                    name={f("unitCost")}
                    type="number"
                    min={0}
                    step={0.01}
                    defaultValue={v?.[f("unitCost")] ?? (item.unitCost == null ? "" : String(item.unitCost))}
                  />
                </Field>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" name={f("checked")} required defaultChecked={v?.[f("checked")] === "on"} className="size-4 accent-primary" />
                Checked against the packs
              </label>
            </fieldset>
          )
        })}
      </div>
    </>
  )
}
