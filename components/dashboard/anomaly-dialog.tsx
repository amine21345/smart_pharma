"use client"

import { resolveAnomaly } from "@/app/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"

/** Owner/pharmacist: close one "worth checking" flag. */
export function ResolveAnomalyDialog({ anomaly }: { anomaly: { id: string; title: string; reason: string } }) {
  return (
    <FormDialog
      trigger="Resolve"
      triggerVariant="outline"
      triggerSize="sm"
      title={anomaly.title}
      description={anomaly.reason}
      submitLabel="Save"
      action={resolveAnomaly.bind(null, anomaly.id)}
    >
      {({ id, values: v }) => (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-status`}>Outcome</FieldLabel>
            <NativeSelect id={`${id}-status`} name="status" defaultValue={v?.status ?? "checked"}>
              <NativeSelectOption value="checked">Checked: I looked into it</NativeSelectOption>
              <NativeSelectOption value="dismissed">Dismissed: nothing to look at</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
            <Textarea id={`${id}-note`} name="note" maxLength={500} rows={3} defaultValue={v?.note} placeholder="What you found, e.g. a school order" />
            <FieldDescription>Needed when checked; optional when dismissed.</FieldDescription>
          </Field>
        </>
      )}
    </FormDialog>
  )
}
