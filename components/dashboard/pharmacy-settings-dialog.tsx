"use client"

import { setEmailDigest, updatePharmacy } from "@/app/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import type { Pharmacy } from "@/lib/auth"

const TIMEZONES = [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])]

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
          currency: pharmacy.currency,
          timezone: pharmacy.timezone,
          taxId: pharmacy.taxId ?? "",
          receiptFooter: pharmacy.receiptFooter ?? "",
          paymentMethods: pharmacy.paymentMethods.join(", "),
          maxStaffDiscountPercent: String(pharmacy.maxStaffDiscountPercent),
          safetyStockFromRange: pharmacy.safetyStockFromRange ? "true" : "",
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
            <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
              <Field>
                <FieldLabel htmlFor={`${id}-currency`}>Currency</FieldLabel>
                <Input
                  id={`${id}-currency`}
                  name="currency"
                  required
                  pattern="[A-Za-z]{3}"
                  title="ISO code, e.g. TND, EUR, IDR"
                  maxLength={3}
                  defaultValue={v.currency}
                  className="uppercase"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-timezone`}>Timezone</FieldLabel>
                <NativeSelect id={`${id}-timezone`} name="timezone" defaultValue={v.timezone} className="w-full">
                  {TIMEZONES.map((tz) => (
                    <NativeSelectOption key={tz} value={tz}>
                      {tz}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            <FieldDescription>“Today”, expiry dates and daily sales follow this timezone.</FieldDescription>
            <Field>
              <FieldLabel htmlFor={`${id}-taxId`}>Tax ID (on receipts)</FieldLabel>
              <Input id={`${id}-taxId`} name="taxId" maxLength={50} defaultValue={v.taxId} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-receiptFooter`}>Receipt footer</FieldLabel>
              <Textarea id={`${id}-receiptFooter`} name="receiptFooter" maxLength={300} rows={2} defaultValue={v.receiptFooter} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
              <Field>
                <FieldLabel htmlFor={`${id}-paymentMethods`}>Payment methods</FieldLabel>
                <Input id={`${id}-paymentMethods`} name="paymentMethods" required defaultValue={v.paymentMethods} />
                <FieldDescription>Comma-separated. “cash” is the one counted in the till.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-maxStaffDiscountPercent`}>Staff discount limit (%)</FieldLabel>
                <Input
                  id={`${id}-maxStaffDiscountPercent`}
                  name="maxStaffDiscountPercent"
                  type="number"
                  required
                  min={0}
                  max={100}
                  step={0.01}
                  defaultValue={v.maxStaffDiscountPercent}
                />
              </Field>
            </div>
            <Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="safetyStockFromRange" defaultChecked={v.safetyStockFromRange === "true"} className="size-4" />
                Safety stock from the forecast range
              </label>
              <FieldDescription>
                Auto safety stock becomes the forecast’s high estimate minus its point over the lead time, instead of half the 7-day
                forecast. The 30-day range is still too narrow (see the Model page), so this is off by default.
              </FieldDescription>
            </Field>
          </>
        )
      }}
    </FormDialog>
  )
}

/** Any member (settings above are owner-only): opt in or out of the daily email digest for this pharmacy. */
export function EmailDigestDialog({ pharmacy }: { pharmacy: Pharmacy }) {
  return (
    <FormDialog
      trigger={pharmacy.emailDigest ? "Email digest: on" : "Email digest"}
      triggerVariant="outline"
      title="Daily email digest"
      description={`One email a day after the nightly jobs (02:00), with ${pharmacy.name}'s critical alerts and the reorder suggestions waiting. No email on days with nothing to report.`}
      submitLabel="Save"
      action={setEmailDigest}
    >
      {() => (
        <Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="emailDigest" defaultChecked={pharmacy.emailDigest} className="size-4" />
            Send me the daily digest
          </label>
          <FieldDescription>Goes to the email address you sign in with. Only for you; other members choose for themselves.</FieldDescription>
        </Field>
      )}
    </FormDialog>
  )
}
