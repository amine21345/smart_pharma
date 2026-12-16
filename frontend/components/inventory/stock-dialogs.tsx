"use client"

import {
  changeBatch,
  receiveStock,
  recallBatch,
  setBatchLocation,
  writeOffBatch,
  writeOffExpired,
} from "@/app/(app)/inventory/actions"
import { FormDialog } from "@/components/form-dialog"
import { type ScanResult, ScanField, setField } from "@/components/scan-input"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { parseGs1, sameGtin } from "@/lib/gs1"
import { MOVEMENT_CATEGORIES, formatQty } from "@/lib/stock"

/** A DataMatrix scan fills batch and expiry; `suffix` picks the line in multi-line forms (`:itemId` in PO receive). */
export function fillFromScan(raw: string, form: HTMLFormElement, gtin: string | null | undefined, today: string, suffix = ""): ScanResult {
  const s = parseGs1(raw)
  if (!s) {
    return sameGtin(gtin, raw.trim())
      ? { ok: "Right product, but a plain barcode has no batch or expiry: type them, or scan the DataMatrix." }
      : { error: "Not a DataMatrix of this product. Scan the square code on the pack." }
  }
  if (gtin && s.gtin && !sameGtin(gtin, s.gtin)) return { error: `This pack is another product (GTIN ${s.gtin}).` }
  setField(form, `batchNumber${suffix}`, s.batch)
  setField(form, `expiryDate${suffix}`, s.expiry)
  const read = `batch ${s.batch ?? "not in the code"}, expiry ${s.expiry ?? "not in the code"}`
  if (s.expiry && s.expiry < today) return { error: `This pack expired on ${s.expiry} (${read}).` }
  return { ok: `Filled ${read}. Check them, then the quantity.` }
}

export function ReceiveStockDialog({ medicineId, gtin, today }: { medicineId: string; gtin?: string | null; today: string }) {
  return (
    <FormDialog
      trigger="Receive stock"
      size="lg"
      title="Receive stock"
      description="Adds a batch, or tops up an existing batch with the same number and expiry."
      submitLabel="Receive"
      action={receiveStock.bind(null, medicineId)}
    >
      {({ id, values: v }) => (
        <>
          <ScanField id={id} onScan={(raw, form) => fillFromScan(raw, form, gtin, today)} description="Fills batch and expiry. Or type them below." />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-batchNumber`}>Batch number</FieldLabel>
              <Input id={`${id}-batchNumber`} name="batchNumber" required maxLength={50} defaultValue={v?.batchNumber} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-expiryDate`}>Expiry date</FieldLabel>
              <Input id={`${id}-expiryDate`} name="expiryDate" type="date" required min={today} defaultValue={v?.expiryDate} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-quantity`}>Quantity</FieldLabel>
              <Input id={`${id}-quantity`} name="quantity" type="number" required min={0.01} step={0.01} defaultValue={v?.quantity} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-unitCost`}>Unit cost (optional)</FieldLabel>
              <Input id={`${id}-unitCost`} name="unitCost" type="number" min={0} step={0.01} defaultValue={v?.unitCost} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={`${id}-location`}>Location (optional)</FieldLabel>
            <Input id={`${id}-location`} name="location" maxLength={50} placeholder="Shelf A3, fridge…" defaultValue={v?.location} />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-reason`}>Note (optional)</FieldLabel>
            <Input id={`${id}-reason`} name="reason" maxLength={300} placeholder="Delivery note, supplier…" defaultValue={v?.reason} />
          </Field>
        </>
      )}
    </FormDialog>
  )
}

/** Adjust (owner/pharmacist) or return to supplier, for one batch. */
export function BatchDialog({
  kind,
  batch,
}: {
  kind: "adjust" | "return"
  batch: { id: string; batchNumber: string; quantity: number }
}) {
  const adjust = kind === "adjust"
  return (
    <FormDialog
      trigger={adjust ? "Adjust" : "Return"}
      triggerVariant="outline"
      triggerSize="sm"
      disabled={!adjust && batch.quantity <= 0}
      title={adjust ? "Adjust stock" : "Return to supplier"}
      description={`Batch ${batch.batchNumber}, ${formatQty(batch.quantity)} in stock.`}
      submitLabel="Save"
      action={changeBatch.bind(null, batch.id, kind)}
    >
      {({ id, values: v }) => (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-quantity`}>Quantity</FieldLabel>
            <Input
              id={`${id}-quantity`}
              name="quantity"
              type="number"
              required
              step={0.01}
              {...(adjust ? { min: -batch.quantity } : { min: 0.01, max: batch.quantity })}
              defaultValue={v?.quantity}
            />
            <FieldDescription>
              {adjust
                ? "Negative removes units (e.g. -2 for breakage), positive adds them after a count."
                : "Units sent back to the supplier."}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-reason`}>{adjust ? "Reason" : "Reason (optional)"}</FieldLabel>
            <Input id={`${id}-reason`} name="reason" required={adjust} maxLength={300} defaultValue={v?.reason} />
          </Field>
        </>
      )}
    </FormDialog>
  )
}

type BatchRef = { id: string; batchNumber: string; quantity: number }
const WRITE_OFF_CATEGORIES = (["damaged", "expired", "recalled", "lost", "other"] as const).map((c) => [c, MOVEMENT_CATEGORIES[c]])

/** Owner/pharmacist: units lost, with a required category (phase 19 reports losses by category). */
export function WriteOffDialog({ batch, defaultCategory = "damaged" }: { batch: BatchRef; defaultCategory?: string }) {
  return (
    <FormDialog
      trigger="Write off"
      size="lg"
      triggerVariant="outline"
      triggerSize="sm"
      disabled={batch.quantity <= 0}
      title="Write off stock"
      description={`Batch ${batch.batchNumber}, ${formatQty(batch.quantity)} in stock.`}
      submitLabel="Write off"
      submitVariant="destructive"
      action={writeOffBatch.bind(null, batch.id)}
    >
      {({ id, values: v }) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-quantity`}>Units</FieldLabel>
              <Input
                id={`${id}-quantity`}
                name="quantity"
                type="number"
                required
                min={0.01}
                max={batch.quantity}
                step={0.01}
                defaultValue={v?.quantity ?? batch.quantity}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-category`}>Reason</FieldLabel>
              <NativeSelect id={`${id}-category`} name="category" defaultValue={v?.category ?? defaultCategory} className="w-full">
                {WRITE_OFF_CATEGORIES.map(([value, label]) => (
                  <NativeSelectOption key={value} value={value}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
            <Input id={`${id}-note`} name="note" maxLength={300} defaultValue={v?.note} />
          </Field>
        </>
      )}
    </FormDialog>
  )
}

/** Owner/pharmacist: recall blocks the batch from sale and stock until written off or returned. */
export function RecallDialog({ batch }: { batch: BatchRef & { recalledAt: string | null } }) {
  const lift = !!batch.recalledAt
  return (
    <FormDialog
      trigger={lift ? "Lift recall" : "Recall"}
      triggerVariant="outline"
      triggerSize="sm"
      title={lift ? "Lift the recall" : "Recall batch"}
      description={
        lift
          ? `Batch ${batch.batchNumber} becomes sellable again. Only do this if the recall notice was withdrawn.`
          : `Batch ${batch.batchNumber} can no longer be sold and stops counting as stock. It stays in alerts until you write it off or return it.`
      }
      submitLabel={lift ? "Lift recall" : "Recall"}
      submitVariant={lift ? "default" : "destructive"}
      action={recallBatch.bind(null, batch.id, lift)}
    >
      {lift
        ? undefined
        : ({ id, values: v }) => (
            <Field>
              <FieldLabel htmlFor={`${id}-note`}>Recall notice</FieldLabel>
              <Input id={`${id}-note`} name="note" required maxLength={300} placeholder="Reference, supplier, reason" defaultValue={v?.note} />
            </Field>
          )}
    </FormDialog>
  )
}

export function LocationDialog({ batch }: { batch: { id: string; batchNumber: string; location: string | null } }) {
  return (
    <FormDialog
      trigger={batch.location ?? "Set"}
      triggerVariant="ghost"
      triggerSize="sm"
      title="Batch location"
      description={`Where batch ${batch.batchNumber} is kept. Counts can be done by location.`}
      submitLabel="Save"
      action={setBatchLocation.bind(null, batch.id)}
    >
      {({ id, values: v }) => (
        <Field>
          <FieldLabel htmlFor={`${id}-location`}>Location</FieldLabel>
          <Input id={`${id}-location`} name="location" maxLength={50} placeholder="Empty to clear" defaultValue={v?.location ?? batch.location ?? ""} />
        </Field>
      )}
    </FormDialog>
  )
}

/** Owner/pharmacist: one action for every expired batch with stock. */
export function WriteOffExpiredDialog({ batches, units, value }: { batches: number; units: number; value: string }) {
  return (
    <FormDialog
      trigger="Write off expired"
      triggerVariant="outline"
      disabled={batches === 0}
      title="Write off expired stock"
      description={`${batches} expired batch${batches === 1 ? "" : "es"}, ${formatQty(units)} units worth ${value} at cost, go to 0 with an “expired” movement each.`}
      submitLabel="Write off all"
      submitVariant="destructive"
      action={writeOffExpired}
    />
  )
}
