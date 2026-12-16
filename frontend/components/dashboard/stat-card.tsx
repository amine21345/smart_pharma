import type { LucideIcon } from "lucide-react"
import Link from "next/link"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

// Colour means something here: icons stay brand-tinted until a number needs attention.
const TONES = {
  default: { tile: "bg-secondary text-secondary-foreground", value: "" },
  warning: { tile: "bg-warning/18 text-warning-foreground", value: "text-warning-foreground" },
  destructive: { tile: "bg-destructive/10 text-destructive-foreground", value: "text-destructive-foreground" },
}

/** Label + icon, a big number, one line of context. Lay several out in a grid. */
export function StatCard({
  icon: Icon,
  label,
  value,
  note,
  tone = "default",
  href,
}: {
  icon: LucideIcon
  label: string
  value: React.ReactNode
  note?: React.ReactNode
  tone?: keyof typeof TONES
  href?: string
}) {
  const t = TONES[tone]
  const body = (
    <Card
      size="sm"
      className={cn("h-full gap-2 px-4", href && "transition-[box-shadow,background-color] group-hover/stat:bg-muted/40 group-hover/stat:shadow-sm")}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", t.tile)} aria-hidden>
          <Icon className="size-4" />
        </span>
      </div>
      <p data-slot="stat-value" className={cn("text-[1.75rem] leading-none font-semibold tracking-tight", t.value)}>
        {value}
      </p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </Card>
  )
  return href ? (
    <Link href={href} className="group/stat rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      {body}
    </Link>
  ) : (
    body
  )
}

export function StatCardSkeleton() {
  return <Skeleton className="h-[7.25rem] rounded-xl" />
}
