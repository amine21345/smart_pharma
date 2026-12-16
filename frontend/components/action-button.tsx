"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"

export type ActionResult = { error?: string; message?: string } | undefined

/** A one-click Server Action (nothing to confirm or fill in), with its outcome shown next to the button. */
export function ActionButton({
  action,
  label,
  pendingLabel,
}: {
  action: () => Promise<ActionResult>
  label: string
  pendingLabel: string
}) {
  const [state, formAction, pending] = useActionState(action, undefined)
  return (
    <form action={formAction} className="flex flex-wrap items-center justify-end gap-2">
      {state?.error && <span className="text-sm text-destructive">{state.error}</span>}
      {state?.message && <span className="text-sm text-muted-foreground">{state.message}</span>}
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? pendingLabel : label}
      </Button>
    </form>
  )
}
