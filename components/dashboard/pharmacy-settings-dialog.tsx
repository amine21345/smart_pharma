"use client"

import { updatePharmacy } from "@/app/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { Pharmacy } from "@/lib/auth"

export function PharmacySettingsDialog({ pharmacy }: { pharmacy: Pharmacy }) {
  return (
    <FormDialog
      trigger="Pharmacy settings"
      triggerVariant="outline"
      title="Pharmacy settings"
      submitLabel="Save settings"
      action={updatePharmacy}
    >
      {({ id, values }) => {
        const v = values ?? {
          name: pharmacy.name,
          address: pharmacy.address ?? "",
          expiryWarningDays: String(pharmacy.expiryWarningDays),
        }
        return (
          <>
            <Field>
              <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
              <Input id={`${id}-name`} name="name" required maxLength={150} defaultValue={v.name} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-address`}>Address</FieldLabel>
              <Input id={`${id}-address`} name="address" maxLength={300} defaultValue={v.address} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-expiryWarningDays`}>Expiry warning (days)</FieldLabel>
              <Input
                id={`${id}-expiryWarningDays`}
                name="expiryWarningDays"
                type="number"
                required
                min={1}
                max={365}
                step={1}
                defaultValue={v.expiryWarningDays}
                className="max-w-40"
              />
              <FieldDescription>Batches expiring within this many days are flagged on the dashboard and in inventory.</FieldDescription>
            </Field>
          </>
        )
      }}
    </FormDialog>
  )
}
