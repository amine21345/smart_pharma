"use client"

import { createMedicine, deleteMedicine, importPrices, updateMedicine } from "@/app/(app)/inventory/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"

type MedicineFields = {
  id: string
  name: string
  genericName: string | null
  atcCode: string | null
  form: string | null
  strength: string | null
  minStock: number
  leadTimeDays: number
  safetyStock: number | null
  shelfLifeDays: number
  sellingPrice: number | null
  taxRate: number
  gtin: string | null
  prescriptionRequired: boolean
  packSize: number
  sellBy: "unit" | "pack"
}

/** Add a medicine, or edit one when `medicine` is given. `canPrice` = owner/pharmacist (sees price and tax). */
export function MedicineDialog({ medicine, canPrice }: { medicine?: MedicineFields; canPrice: boolean }) {
  const editing = !!medicine
  return (
    <FormDialog
      trigger={editing ? "Edit" : "Add medicine"}
      size="lg"
      triggerVariant={editing ? "outline" : "default"}
      title={editing ? `Edit ${medicine.name}` : "Add medicine"}
      description={editing ? undefined : "Stock is added per batch once the medicine exists."}
      submitLabel={editing ? "Save changes" : "Add medicine"}
      action={editing ? updateMedicine.bind(null, medicine.id) : createMedicine}
    >
      {({ id, values }) => {
        // After a failed save show what was typed; otherwise the current medicine (or empty).
        const v = values ?? {
          name: medicine?.name ?? "",
          genericName: medicine?.genericName ?? "",
          atcCode: medicine?.atcCode ?? "",
          form: medicine?.form ?? "",
          strength: medicine?.strength ?? "",
          minStock: String(medicine?.minStock ?? 0),
          leadTimeDays: String(medicine?.leadTimeDays ?? 7),
          safetyStock: medicine?.safetyStock == null ? "" : String(medicine.safetyStock),
          shelfLifeDays: String(medicine?.shelfLifeDays ?? 730),
          sellingPrice: medicine?.sellingPrice == null ? "" : String(medicine.sellingPrice),
          taxRate: String(medicine?.taxRate ?? 0),
          gtin: medicine?.gtin ?? "",
          prescriptionRequired: medicine?.prescriptionRequired ? "true" : "",
          packSize: String(medicine?.packSize ?? 1),
          sellBy: medicine?.sellBy ?? "unit",
        }
        return (
          <>
            <Field>
              <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
              <Input id={`${id}-name`} name="name" required maxLength={150} placeholder="Doliprane 500" defaultValue={v.name} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={`${id}-genericName`}>Generic name</FieldLabel>
                <Input id={`${id}-genericName`} name="genericName" maxLength={150} placeholder="Paracetamol" defaultValue={v.genericName} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-atcCode`}>ATC code</FieldLabel>
                <Input
                  id={`${id}-atcCode`}
                  name="atcCode"
                  placeholder="N02BE01"
                  pattern="[A-Za-z]\d{2}([A-Za-z]{1,2}(\d{1,2})?)?"
                  title="WHO ATC code, e.g. N02BE or N02BE01"
                  defaultValue={v.atcCode}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-form`}>Form</FieldLabel>
                <Input id={`${id}-form`} name="form" maxLength={50} placeholder="Tablet" defaultValue={v.form} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-strength`}>Strength</FieldLabel>
                <Input id={`${id}-strength`} name="strength" maxLength={50} placeholder="500 mg" defaultValue={v.strength} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-gtin`}>Barcode</FieldLabel>
                <Input
                  id={`${id}-gtin`}
                  name="gtin"
                  inputMode="numeric"
                  pattern="\d{8,14}"
                  title="8 to 14 digits (EAN/GTIN)"
                  placeholder="Scan or type"
                  defaultValue={v.gtin}
                />
              </Field>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" name="prescriptionRequired" defaultChecked={v.prescriptionRequired === "true"} className="size-4" />
                Prescription required
              </label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={`${id}-packSize`}>Units per pack</FieldLabel>
                <Input id={`${id}-packSize`} name="packSize" type="number" required min={1} max={10000} step={1} defaultValue={v.packSize} />
                <FieldDescription>Stock is always counted in units.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-sellBy`}>Sold by</FieldLabel>
                <NativeSelect id={`${id}-sellBy`} name="sellBy" defaultValue={v.sellBy} className="w-full">
                  <NativeSelectOption value="unit">Unit</NativeSelectOption>
                  <NativeSelectOption value="pack">Pack</NativeSelectOption>
                </NativeSelect>
              </Field>
            </div>
            {canPrice && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={`${id}-sellingPrice`}>Selling price per pack</FieldLabel>
                  <Input id={`${id}-sellingPrice`} name="sellingPrice" type="number" min={0} step={0.001} placeholder="Not priced" defaultValue={v.sellingPrice} />
                  <FieldDescription>Tax included. Empty = can&apos;t be sold yet.</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-taxRate`}>Tax rate (%)</FieldLabel>
                  <Input id={`${id}-taxRate`} name="taxRate" type="number" required min={0} max={100} step={0.01} defaultValue={v.taxRate} />
                </Field>
              </div>
            )}
            <Field>
              <FieldLabel htmlFor={`${id}-minStock`}>Minimum stock</FieldLabel>
              <Input id={`${id}-minStock`} name="minStock" type="number" min={0} step={1} defaultValue={v.minStock} className="max-w-40" />
              <FieldDescription>Below this, the medicine is flagged as low stock.</FieldDescription>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={`${id}-leadTimeDays`}>Lead time (days)</FieldLabel>
                <Input id={`${id}-leadTimeDays`} name="leadTimeDays" type="number" required min={1} max={90} step={1} defaultValue={v.leadTimeDays} />
                <FieldDescription>Days between ordering and delivery.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-safetyStock`}>Safety stock (optional)</FieldLabel>
                <Input id={`${id}-safetyStock`} name="safetyStock" type="number" min={0} step={0.01} placeholder="Auto" defaultValue={v.safetyStock} />
                <FieldDescription>Empty = half of the 7-day forecast.</FieldDescription>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor={`${id}-shelfLifeDays`}>Typical shelf life (days)</FieldLabel>
              <Input id={`${id}-shelfLifeDays`} name="shelfLifeDays" type="number" required min={1} max={3650} step={1} defaultValue={v.shelfLifeDays} className="max-w-40" />
              <FieldDescription>An assumption: reorder suggestions never exceed what the forecast sells in this time.</FieldDescription>
            </Field>
          </>
        )
      }}
    </FormDialog>
  )
}

export function DeleteMedicineDialog({ medicine }: { medicine: { id: string; name: string } }) {
  return (
    <FormDialog
      trigger="Delete"
      triggerVariant="ghost"
      title={`Delete ${medicine.name}?`}
      description="It disappears from the inventory. If it has stock history, that history is kept for reports and forecasts."
      submitLabel="Delete"
      submitVariant="destructive"
      action={() => deleteMedicine(medicine.id)}
    />
  )
}

export function ImportPricesDialog() {
  return (
    <FormDialog
      trigger="Import prices"
      triggerVariant="outline"
      title="Update prices from a CSV"
      description="Every change is kept in each medicine's price history. Past sales keep the price they were sold at."
      submitLabel="Update prices"
      action={importPrices}
    >
      {({ id }) => (
        <Field>
          <FieldLabel htmlFor={`${id}-file`}>CSV file</FieldLabel>
          <Input id={`${id}-file`} name="file" type="file" accept=".csv,text/csv" required />
          <FieldDescription>
            Columns <code>medicine,price</code> and optionally <code>taxRate</code>. Medicine by barcode, name or ATC code; price
            per pack, tax included; an empty tax rate keeps the current one. If any row is wrong, nothing changes. Max 5 MB.
          </FieldDescription>
        </Field>
      )}
    </FormDialog>
  )
}
