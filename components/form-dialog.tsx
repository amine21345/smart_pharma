"use client"

import { XIcon } from "lucide-react"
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
import { cn } from "@/lib/utils"

export type FormState = { ok?: boolean; error?: string; values?: Record<string, string> } | undefined

type ButtonProps = React.ComponentProps<typeof Button>

/**
 * Every create / update / delete in the app happens in one of these: a trigger button opens a
 * modal form that runs a Server Action. `{ ok: true }` closes it; `{ error, values }` keeps it open
 * with the message and what the user typed. Actions that redirect simply navigate away.
 *
 * Title and buttons stay pinned while long forms scroll, so Save is always in reach. `size="lg"`
 * gives long forms room for two columns; left unset, a form that already lays fields out in
 * `grid sm:grid-cols-2` rows widens to lg by itself.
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
  size,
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
  size?: "default" | "lg"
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
  const fields = children?.({ id, values: state?.error ? state.values : undefined })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant={triggerVariant} size={triggerSize} />} disabled={disabled}>
        {trigger}
      </DialogTrigger>
      <DialogContent
        size={size ?? "default"}
        showCloseButton={false}
        // ponytail: auto-widen by CSS so existing two-column forms get room without each caller opting in
        className={cn(!size && "sm:has-[[data-slot=field-group]>.grid]:max-w-2xl")}
      >
        <form action={formAction} className="flex flex-col">
          <DialogHeader sticky={!!fields}>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
            <DialogClose
              render={<Button type="button" variant="ghost" size="icon-sm" className="absolute top-4 right-4 text-muted-foreground" />}
            >
              <XIcon />
              <span className="sr-only">Close</span>
            </DialogClose>
          </DialogHeader>
          {(fields || state?.error) && (
            <FieldGroup className="gap-5 py-5">
              {state?.error && (
                <Alert variant="destructive">
                  <AlertDescription className="whitespace-pre-line">{state.error}</AlertDescription>
                </Alert>
              )}
              {fields}
            </FieldGroup>
          )}
          <DialogFooter sticky={!!fields} className={fields || state?.error ? undefined : "mt-6"}>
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
