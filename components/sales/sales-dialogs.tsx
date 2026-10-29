"use client"

import { useState } from "react"
import { createSale, importSales, returnSale, voidSale } from "@/app/(app)/sales/actions"
import { FormDialog } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { formatQty } from "@/lib/stock"

type Pick = { id: string; name: string; stock: number; priced: boolean }

export function NewSaleDialog({ medicines, defaultMedicineId }: { medicines: Pick[]; defaultMedicineId?: string }) {
  return (
    <FormDialog
      trigger="New sale"
      title="New sale"
      description="Stock is taken from the batches that expire first."
      submitLabel="Confirm sale"
      action={createSale}
    >
      {({ id }) => <SaleLines id={id} medicines={medicines} defaultMedicineId={defaultMedicineId} />}
    </FormDialog>
  )
}

// Lives inside the dialog, so its lines reset each time the dialog opens and survive a failed submit.
function SaleLines({ id, medicines, defaultMedicineId }: { id: string; medicines: Pick[]; defaultMedicineId?: string }) {
  const [lines, setLines] = useState([{ key: 0, medicineId: defaultMedicineId ?? "" }])
  const add = () => setLines((l) => [...l, { key: (l.at(-1)?.key ?? 0) + 1, medicineId: "" }])
  const remove = (key: number) => setLines((l) => l.filter((x) => x.key !== key))
  const setMedicine = (key: number, medicineId: string) =>
    setLines((l) => l.map((x) => (x.key === key ? { ...x, medicineId } : x)))

  return (
    <>
      {lines.map((line, i) => {
        const stock = medicines.find((m) => m.id === line.medicineId)?.stock
        return (
          <div key={line.key} className="grid grid-cols-[1fr_7rem_auto] items-end gap-2">
            <Field>
              <FieldLabel htmlFor={`${id}-m${line.key}`} className={i > 0 ? "sr-only" : undefined}>
                Medicine
              </FieldLabel>
              <NativeSelect
                id={`${id}-m${line.key}`}
                name="medicineId"
                required
                value={line.medicineId}
                onChange={(e) => setMedicine(line.key, e.target.value)}
                className="w-full"
              >
                <NativeSelectOption value="">Choose…</NativeSelectOption>
                {medicines.map((m) => (
                  <NativeSelectOption key={m.id} value={m.id} disabled={m.stock <= 0 || !m.priced}>
                    {m.name} ({m.priced ? `${formatQty(m.stock)} in stock` : "not priced"})
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-q${line.key}`} className={i > 0 ? "sr-only" : undefined}>
                Quantity
              </FieldLabel>
              <Input id={`${id}-q${line.key}`} name="quantity" type="number" required min={0.01} max={stock} step={0.01} />
            </Field>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={lines.length === 1}
              onClick={() => remove(line.key)}
              aria-label={`Remove line ${i + 1}`}
            >
              Remove
            </Button>
          </div>
        )
      })}
      <Button type="button" variant="outline" size="sm" className="w-fit" onClick={add} disabled={lines.length >= 100}>
        Add line
      </Button>
    </>
  )
}

export function ImportSalesDialog() {
  return (
    <FormDialog
      trigger="Import CSV"
      triggerVariant="outline"
      title="Import sales history"
      description="Past sales for forecasting. They don't change current stock."
      submitLabel="Import"
      action={importSales}
    >
      {({ id }) => (
        <Field>
          <FieldLabel htmlFor={`${id}-file`}>CSV file</FieldLabel>
          <Input id={`${id}-file`} name="file" type="file" accept=".csv,text/csv" required />
          <FieldDescription>
            Columns <code>date,medicine,quantity</code>. Date as YYYY-MM-DD, medicine by name or ATC code, one row per
            medicine per day. If any row is wrong, nothing is imported and the rows to fix are listed. Max 5 MB.
          </FieldDescription>
        </Field>
      )}
    </FormDialog>
  )
}

export function VoidSaleDialog({ saleId }: { saleId: string }) {
  return (
    <FormDialog
      trigger="Void"
      triggerVariant="ghost"
      triggerSize="sm"
      title="Void this sale?"
      description="Its units go back into the batches they came from. The sale stays in the history, marked as voided."
      submitLabel="Void sale"
      submitVariant="destructive"
      action={() => voidSale(saleId)}
    />
  )
}

type ReturnLine = { id: string; medicineName: string; batchNumber: string | null; quantity: number; returnedQuantity: number }

/** Partial return: per line, how many come back and whether they can be resold. */
export function ReturnSaleDialog({ saleId, items, refundMethods }: { saleId: string; items: ReturnLine[]; refundMethods: string[] }) {
  const open = items.filter((i) => i.quantity > i.returnedQuantity)
  return (
    <FormDialog
      trigger="Return"
      triggerVariant="ghost"
      triggerSize="sm"
      disabled={open.length === 0}
      title="Return items"
      description="Resellable units go back to the batch they came from. Opened or damaged ones are refunded but never return to stock."
      submitLabel="Record return"
      action={returnSale.bind(null, saleId)}
    >
      {({ id }) => (
        <>
          {open.map((i) => {
            const left = Math.round((i.quantity - i.returnedQuantity) * 100) / 100
            return (
              <div key={i.id} className="grid grid-cols-[1fr_6rem_auto] items-end gap-3">
                <div className="text-sm">
                  {i.medicineName}
                  <div className="text-xs text-muted-foreground">
                    batch {i.batchNumber ?? "—"} · {formatQty(left)} can be returned
                  </div>
                </div>
                <Field>
                  <FieldLabel htmlFor={`${id}-q-${i.id}`} className="sr-only">
                    Quantity of {i.medicineName}
                  </FieldLabel>
                  <Input id={`${id}-q-${i.id}`} name={`qty-${i.id}`} type="number" min={0} max={left} step={0.01} placeholder="0" />
                </Field>
                <label className="flex items-center gap-2 pb-2 text-sm">
                  <input type="checkbox" name={`restock-${i.id}`} defaultChecked className="size-4" />
                  Resellable
                </label>
              </div>
            )
          })}
          <Field>
            <FieldLabel htmlFor={`${id}-reason`}>Reason</FieldLabel>
            <Input id={`${id}-reason`} name="reason" required maxLength={300} placeholder="Wrong strength, allergy, …" />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-method`}>Refund with</FieldLabel>
            <NativeSelect id={`${id}-method`} name="refundMethod" className="w-full">
              {refundMethods.map((m) => (
                <NativeSelectOption key={m} value={m}>
                  {m}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>A cash refund comes out of your open till.</FieldDescription>
          </Field>
        </>
      )}
    </FormDialog>
  )
}
