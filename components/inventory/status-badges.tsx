import { Badge } from "@/components/ui/badge"
import type { Status } from "@/lib/stock"

export const GREEN = "bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400"
export const AMBER = "bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400"

export function StatusBadges({ statuses }: { statuses: Status[] }) {
  if (statuses.length === 0)
    return (
      <Badge variant="secondary" className={GREEN}>
        OK
      </Badge>
    )
  return (
    <div className="flex flex-wrap gap-1">
      {statuses.map((s) =>
        s.tone === "red" ? (
          <Badge key={s.label} variant="destructive">
            {s.label}
          </Badge>
        ) : (
          <Badge key={s.label} variant="secondary" className={AMBER}>
            {s.label}
          </Badge>
        )
      )}
    </div>
  )
}
