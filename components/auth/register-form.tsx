"use client"

import { useActionState, useId } from "react"
import { register } from "@/app/actions"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

export function RegisterForm() {
  const [state, action, pending] = useActionState(register, undefined)
  const id = useId() // unique ids: Next keeps other visited pages' forms in the DOM
  const v = state?.values

  return (
    <form action={action}>
      <FieldGroup>
        {state?.error && (
          <Alert variant="destructive">
            <AlertDescription>{state.error}</AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor={`${id}-fullName`}>Full name</FieldLabel>
          <Input id={`${id}-fullName`} name="fullName" autoComplete="name" required maxLength={100} defaultValue={v?.fullName} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
          <Input id={`${id}-email`} name="email" type="email" autoComplete="email" required defaultValue={v?.email} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-password`}>Password</FieldLabel>
          <Input id={`${id}-password`} name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
          <FieldDescription>At least 8 characters.</FieldDescription>
        </Field>
        <FieldSeparator>Your pharmacy</FieldSeparator>
        <Field>
          <FieldLabel htmlFor={`${id}-pharmacyName`}>Pharmacy name</FieldLabel>
          <Input id={`${id}-pharmacyName`} name="pharmacyName" required maxLength={150} defaultValue={v?.pharmacyName} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-pharmacyAddress`}>Address (optional)</FieldLabel>
          <Input id={`${id}-pharmacyAddress`} name="pharmacyAddress" autoComplete="street-address" maxLength={300} defaultValue={v?.pharmacyAddress} />
        </Field>
        <Button type="submit" disabled={pending}>
          {pending ? "Creating account…" : "Create account"}
        </Button>
      </FieldGroup>
    </form>
  )
}
