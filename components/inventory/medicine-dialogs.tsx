"use client"

import { createMedicine, deleteMedicine, updateMedicine } from "@/app/(app)/inventory/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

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
}

/** Add a medicine, or edit one when `medicine` is given. */
export function MedicineDialog({ medicine }: { medicine?: MedicineFields }) {
  const editing = !!medicine
  return (
    <FormDialog
      trigger={editing ? "Edit" : "Add medicine"}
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
            </div>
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
