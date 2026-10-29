"use client"

import { changeBatch, receiveStock } from "@/app/(app)/inventory/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { formatQty } from "@/lib/stock"

export function ReceiveStockDialog({ medicineId, today }: { medicineId: string; today: string }) {
  return (
    <FormDialog
      trigger="Receive stock"
      title="Receive stock"
      description="Adds a batch, or tops up an existing batch with the same number and expiry."
      submitLabel="Receive"
      action={receiveStock.bind(null, medicineId)}
    >
      {({ id, values: v }) => (
        <>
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
