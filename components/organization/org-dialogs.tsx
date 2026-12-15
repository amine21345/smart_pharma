"use client"

import {
  addOrgMember,
  attachPharmacy,
  cancelTransfer,
  createGroupOrder,
  createOrganization,
  detachPharmacy,
  receiveTransfer,
  removeOrgMember,
  requestTransfer,
  shipTransfer,
} from "@/app/(app)/organization/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { formatQty } from "@/lib/stock"

// Every org write happens in a dialog (project rule); the /organization page itself is a view.

export function CreateOrganizationDialog() {
  return (
    <FormDialog
      trigger="Create organization"
      title="Create an organization"
      description="Groups pharmacies you own: one view of their stock, transfers between them and group orders. You become its org admin."
      submitLabel="Create"
      action={createOrganization}
    >
      {({ id, values: v }) => (
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
          <Input id={`${id}-name`} name="name" required maxLength={150} defaultValue={v?.name} />
        </Field>
      )}
    </FormDialog>
  )
}

export function AttachPharmacyDialog({ orgId, pharmacies }: { orgId: string; pharmacies: { id: string; name: string }[] }) {
  return (
    <FormDialog
      trigger="Add pharmacy"
      triggerSize="sm"
      disabled={pharmacies.length === 0}
      title="Add a pharmacy"
      description="Only pharmacies you own and that are in no organization yet. Its own team, roles and data stay as they are."
      submitLabel="Add"
      action={attachPharmacy.bind(null, orgId)}
    >
      {({ id, values: v }) => (
        <Field>
          <FieldLabel htmlFor={`${id}-pharmacyId`}>Pharmacy</FieldLabel>
          <NativeSelect id={`${id}-pharmacyId`} name="pharmacyId" required defaultValue={v?.pharmacyId} className="w-full">
            {pharmacies.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      )}
    </FormDialog>
  )
}

export function DetachPharmacyDialog({ orgId, pharmacy }: { orgId: string; pharmacy: { id: string; name: string } }) {
  return (
    <FormDialog
      trigger="Remove"
      triggerVariant="ghost"
      triggerSize="sm"
      title={`Remove ${pharmacy.name} from the organization?`}
      description="It becomes a single pharmacy again. Refused while transfers to or from it are still open."
      submitLabel="Remove"
      submitVariant="destructive"
      action={() => detachPharmacy(orgId, pharmacy.id)}
    />
  )
}

export function AddOrgMemberDialog({ orgId }: { orgId: string }) {
  return (
    <FormDialog trigger="Add member" triggerSize="sm" title="Add an organization member" submitLabel="Add" action={addOrgMember.bind(null, orgId)}>
      {({ id, values: v }) => (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
            <Input id={`${id}-email`} name="email" type="email" required defaultValue={v?.email} />
            <FieldDescription>They must have registered already.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
            <NativeSelect id={`${id}-role`} name="role" defaultValue={v?.role ?? "org_viewer"} className="w-full">
              <NativeSelectOption value="org_viewer">Org viewer: sees every location, changes nothing</NativeSelectOption>
              <NativeSelectOption value="org_admin">Org admin: also adds pharmacies and members, makes group orders</NativeSelectOption>
            </NativeSelect>
            <FieldDescription>Working in a pharmacy (selling, shipping, receiving) still needs a role in that pharmacy.</FieldDescription>
          </Field>
        </>
      )}
    </FormDialog>
  )
}

export function RemoveOrgMemberDialog({ orgId, member }: { orgId: string; member: { userId: string; fullName: string } }) {
  return (
    <FormDialog
      trigger="Remove"
      triggerVariant="ghost"
      triggerSize="sm"
      title={`Remove ${member.fullName}?`}
      description="Removes their organization access only; their pharmacy roles stay. The last org admin can't be removed."
      submitLabel="Remove"
      submitVariant="destructive"
      action={() => removeOrgMember(orgId, member.userId)}
    />
  )
}

type Draft = { id: string; pharmacyId: string; pharmacyName: string; supplierName: string | null; itemCount: number; totalUnits: number }

/** Combine draft orders (accepted suggestions) of several locations into one group order. */
export function GroupOrderDialog({
  orgId,
  drafts,
  pharmacies,
  defaultLead,
}: {
  orgId: string
  drafts: Draft[]
  pharmacies: { id: string; name: string }[]
  defaultLead?: string
}) {
  return (
    <FormDialog
      trigger="Group order"
      triggerSize="sm"
      disabled={drafts.length < 2}
      size="lg"
      title="Combine drafts into a group order"
      description="One draft order for the supplier, with each line still delivered to its own pharmacy. The ticked drafts are merged into it. Set the supplier and send it from the lead pharmacy's order page."
      submitLabel="Create group order"
      action={createGroupOrder.bind(null, orgId)}
    >
      {({ id, values: v }) => (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-medium">Drafts</legend>
            {drafts.map((d) => (
              <label
                key={d.id}
                className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border p-3 text-sm transition-colors has-checked:border-primary/50 has-checked:bg-primary/5"
              >
                <input type="checkbox" name="order" value={d.id} defaultChecked className="size-4 accent-primary" />
                <span className="font-medium">{d.pharmacyName}</span>
                <span className="font-mono text-xs text-muted-foreground">#{d.id.slice(0, 8)}</span>
                <span className="w-full pl-7 text-muted-foreground sm:ml-auto sm:w-auto sm:pl-0">
                  {d.supplierName ?? "no supplier"} · {d.itemCount} line{d.itemCount === 1 ? "" : "s"} · {formatQty(d.totalUnits)} units
                </span>
              </label>
            ))}
          </fieldset>
          <Field>
            <FieldLabel htmlFor={`${id}-lead`}>Lead pharmacy</FieldLabel>
            <NativeSelect id={`${id}-lead`} name="leadPharmacyId" defaultValue={v?.leadPharmacyId ?? defaultLead} className="w-full">
              {pharmacies.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>Holds the order: its suppliers, its order page, the receive. Receiving creates batches in each pharmacy.</FieldDescription>
          </Field>
        </>
      )}
    </FormDialog>
  )
}

export function RequestTransferDialog({
  medicineId,
  medicineName,
  transfer: t,
}: {
  medicineId: string
  medicineName: string
  transfer: { fromPharmacyId: string; fromPharmacyName: string; quantity: number; available: number }
}) {
  return (
    <FormDialog
      trigger="Request transfer"
      triggerSize="sm"
      title={`Transfer ${medicineName} from ${t.fromPharmacyName}`}
      description={`They can spare about ${t.available}. They ship it from one batch; you receive the same batch number and expiry.`}
      submitLabel="Request"
      action={requestTransfer.bind(null, t.fromPharmacyId, medicineId)}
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
              max={t.available}
              defaultValue={v?.quantity ?? t.quantity}
              className="max-w-40"
            />
            <FieldDescription>Suggested: {t.quantity}.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
            <Input id={`${id}-note`} name="note" maxLength={300} defaultValue={v?.note} />
          </Field>
        </>
      )}
    </FormDialog>
  )
}

type TransferRow = { id: string; quantity: number; medicineName: string; fromPharmacyName: string; toPharmacyName: string; batchNumber: string | null }

export function ShipTransferDialog({ transfer: t }: { transfer: TransferRow }) {
  return (
    <FormDialog
      trigger="Ship"
      triggerSize="sm"
      title={`Ship ${formatQty(t.quantity)} ${t.medicineName} to ${t.toPharmacyName}?`}
      description="Takes it out of your earliest-expiring usable batch that holds the whole quantity. The batch number and expiry travel with it."
      submitLabel="Ship"
      action={() => shipTransfer(t.id)}
    />
  )
}

export function ReceiveTransferDialog({ transfer: t }: { transfer: TransferRow }) {
  return (
    <FormDialog
      trigger="Receive"
      triggerSize="sm"
      title={`Receive ${formatQty(t.quantity)} ${t.medicineName} from ${t.fromPharmacyName}?`}
      description={`Added to your batch ${t.batchNumber} (created with the same expiry if you don't have it yet).`}
      submitLabel="Receive"
      action={() => receiveTransfer(t.id)}
    />
  )
}

export function CancelTransferDialog({ transfer: t }: { transfer: TransferRow }) {
  return (
    <FormDialog
      trigger="Cancel"
      triggerVariant="ghost"
      triggerSize="sm"
      title="Cancel this transfer?"
      description="Only possible before it ships: no stock has moved yet."
      submitLabel="Cancel transfer"
      submitVariant="destructive"
      action={() => cancelTransfer(t.id)}
    />
  )
}
