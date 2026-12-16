"use client"

import { closeTill, openTill } from "@/app/(app)/pos/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatMoney } from "@/lib/stock"

export function OpenTillDialog() {
  return (
    <FormDialog trigger="Open till" title="Open your till" submitLabel="Open till" action={openTill}>
      {({ id, values }) => (
        <Field>
          <FieldLabel htmlFor={`${id}-float`}>Starting cash in the drawer</FieldLabel>
          <Input id={`${id}-float`} name="openingFloat" type="number" min={0} step={0.001} defaultValue={values?.openingFloat ?? "0"} autoFocus />
          <FieldDescription>Every sale you take until you close belongs to this till.</FieldDescription>
        </Field>
      )}
    </FormDialog>
  )
}

export function CloseTillDialog({ sessionId, expectedCash, currency }: { sessionId: string; expectedCash: number; currency: string }) {
  return (
    <FormDialog
      trigger="Close till"
      triggerVariant="outline"
      title="Close your till"
      description={`Count the cash in the drawer. The app expects ${formatMoney(expectedCash, currency)} (starting cash + cash taken − cash refunded). A closed till can't be changed.`}
      submitLabel="Close till"
      action={closeTill.bind(null, sessionId)}
    >
      {({ id, values }) => (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-counted`}>Cash counted</FieldLabel>
            <Input id={`${id}-counted`} name="countedCash" type="number" required min={0} step={0.001} defaultValue={values?.countedCash} autoFocus />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
            <Textarea id={`${id}-note`} name="note" maxLength={300} rows={2} defaultValue={values?.note} placeholder="Explain any difference" />
          </Field>
        </>
      )}
    </FormDialog>
  )
}
