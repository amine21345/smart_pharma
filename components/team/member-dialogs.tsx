"use client"

import { addMember, changeRole, removeMember } from "@/app/(app)/team/actions"
import { FormDialog } from "@/components/form-dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"

const ROLES = {
  staff: "Staff: sells, receives and counts stock",
  pharmacist: "Pharmacist: also prices, adjusts, approves counts, sees reports",
  owner: "Owner: everything, including the team, settings and audit trail",
} as const

function RoleSelect({ id, defaultValue }: { id: string; defaultValue: string }) {
  return (
    <Field>
      <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
      <NativeSelect id={`${id}-role`} name="role" defaultValue={defaultValue} className="w-full">
        {Object.entries(ROLES).map(([value, label]) => (
          <NativeSelectOption key={value} value={value}>
            {label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  )
}

export function AddMemberDialog() {
  return (
    <FormDialog trigger="Add member" title="Add a team member" submitLabel="Add" action={addMember}>
      {({ id, values: v }) => (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
            <Input id={`${id}-email`} name="email" type="email" required defaultValue={v?.email} />
            <FieldDescription>They need to have registered in SmartPharma first.</FieldDescription>
          </Field>
          <RoleSelect id={id} defaultValue={v?.role ?? "staff"} />
        </>
      )}
    </FormDialog>
  )
}

export function ChangeRoleDialog({ member }: { member: { userId: string; fullName: string; role: string } }) {
  return (
    <FormDialog
      trigger="Change role"
      triggerVariant="outline"
      triggerSize="sm"
      title={`Role of ${member.fullName}`}
      submitLabel="Save"
      action={changeRole.bind(null, member.userId)}
    >
      {({ id }) => <RoleSelect id={id} defaultValue={member.role} />}
    </FormDialog>
  )
}

export function RemoveMemberDialog({ member }: { member: { userId: string; fullName: string } }) {
  return (
    <FormDialog
      trigger="Remove"
      triggerVariant="outline"
      triggerSize="sm"
      title={`Remove ${member.fullName}?`}
      description="They lose access to this pharmacy right away. Their past sales and stock changes keep their name."
      submitLabel="Remove"
      submitVariant="destructive"
      action={removeMember.bind(null, member.userId)}
    />
  )
}
