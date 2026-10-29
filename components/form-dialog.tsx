"use client"

import { useActionState, useId, useState } from "react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { FieldGroup } from "@/components/ui/field"

export type FormState = { ok?: boolean; error?: string; values?: Record<string, string> } | undefined

type ButtonProps = React.ComponentProps<typeof Button>

/**
 * Every create / update / delete in the app happens in one of these: a trigger button opens a
 * modal form that runs a Server Action. `{ ok: true }` closes it; `{ error, values }` keeps it open
 * with the message and what the user typed. Actions that redirect simply navigate away.
 */
export function FormDialog({
  trigger,
  triggerVariant = "default",
  triggerSize = "default",
  disabled,
  title,
  description,
  submitLabel,
  submitVariant = "default",
  action,
  children,
}: {
  trigger: string
  triggerVariant?: ButtonProps["variant"]
  triggerSize?: ButtonProps["size"]
  disabled?: boolean
  title: string
  description?: React.ReactNode
  submitLabel: string
  submitVariant?: ButtonProps["variant"]
  action: (prev: FormState, form: FormData) => Promise<FormState>
  /** Fields. `id` prefixes element ids; `values` are what the user typed before an error. */
  children?: (field: { id: string; values?: Record<string, string> }) => React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const [state, formAction, pending] = useActionState(async (prev: FormState, form: FormData) => {
    const result = await action(prev, form)
    if (result?.ok) setOpen(false)
    return result
  }, undefined)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant={triggerVariant} size={triggerSize} />} disabled={disabled}>
        {trigger}
      </DialogTrigger>
      <DialogContent>
        <form action={formAction}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <FieldGroup className="my-4 gap-4">
            {state?.error && (
              <Alert variant="destructive">
                <AlertDescription className="whitespace-pre-line">{state.error}</AlertDescription>
              </Alert>
            )}
            {children?.({ id, values: state?.error ? state.values : undefined })}
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <Button type="submit" variant={submitVariant} disabled={pending}>
              {pending ? "Saving…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
