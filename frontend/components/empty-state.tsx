import type { LucideIcon } from "lucide-react"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { cn } from "@/lib/utils"

/**
 * An icon, a title and the one-line next step. Inside a card it sits flush; `framed` gives a
 * standalone one (where a table would be) the card border.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  framed,
  className,
  children,
}: {
  icon: LucideIcon
  title: string
  description?: React.ReactNode
  framed?: boolean
  className?: string
  /** An action under the text, e.g. a dialog trigger. */
  children?: React.ReactNode
}) {
  return (
    <Empty className={cn(framed ? "border bg-card shadow-xs" : "p-6", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Empty>
  )
}
