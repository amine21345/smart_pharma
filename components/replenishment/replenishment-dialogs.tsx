"use client"

import { acceptSuggestion, dismissSuggestion } from "@/app/(app)/replenishment/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"

type Pick = { medicineId: string; medicineName: string; suggestedQuantity: number }

/** Accept as suggested, or change the quantity first ("adjust"). Works at 0 too, to order extra. */
export function AcceptDialog({ suggestion: s, suppliers }: { suggestion: Pick; suppliers: { id: string; name: string }[] }) {
  return (
    <FormDialog
      trigger="Accept"
      triggerSize="sm"
      title={`Order ${s.medicineName}`}
      description="Adds it to a draft purchase order. Nothing is ordered until the order is marked as sent."
      submitLabel="Add to draft order"
      action={acceptSuggestion.bind(null, s.medicineId)}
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
              min={1}
              step={1}
              defaultValue={v?.quantity ?? (s.suggestedQuantity > 0 ? s.suggestedQuantity : "")}
              className="max-w-40"
            />
            <FieldDescription>Suggested: {s.suggestedQuantity}.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-supplierId`}>Supplier (optional)</FieldLabel>
            <NativeSelect id={`${id}-supplierId`} name="supplierId" defaultValue={v?.supplierId ?? ""} className="w-full">
              <NativeSelectOption value="">No supplier yet</NativeSelectOption>
              {suppliers.map((sup) => (
                <NativeSelectOption key={sup.id} value={sup.id}>
                  {sup.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>Goes on the newest draft for this supplier, or a new one.</FieldDescription>
          </Field>
        </>
      )}
    </FormDialog>
  )
}

export function DismissDialog({ suggestion: s }: { suggestion: Pick }) {
  return (
    <FormDialog
      trigger="Dismiss"
      triggerVariant="ghost"
      triggerSize="sm"
      title={`Dismiss ${s.medicineName}?`}
      description="Hidden until a newer forecast is generated for it. You can restore it from “Show dismissed”."
      submitLabel="Dismiss"
      action={() => dismissSuggestion(s.medicineId)}
    />
  )
}
