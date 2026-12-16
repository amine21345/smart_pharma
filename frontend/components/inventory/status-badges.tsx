import { Badge } from "@/components/ui/badge"
import type { Status } from "@/lib/stock"
import type { CountStatus } from "@/lib/stock-counts"

export function StatusBadges({ statuses }: { statuses: Status[] }) {
  if (statuses.length === 0) return <Badge variant="success">OK</Badge>
  return (
    <div className="flex flex-wrap gap-1">
      {statuses.map((s) => (
        <Badge key={s.label} variant={s.tone === "red" ? "destructive" : "warning"}>
          {s.label}
        </Badge>
      ))}
    </div>
  )
}

const COUNT = { open: ["warning", "In progress"], approved: ["success", "Approved"], cancelled: ["neutral", "Cancelled"] } as const

/** A stock count: open = still counting (act soon), approved = stock corrected, cancelled = nothing changed. */
export function CountStatusBadge({ status }: { status: CountStatus }) {
  const [variant, label] = COUNT[status]
  return <Badge variant={variant}>{label}</Badge>
}
