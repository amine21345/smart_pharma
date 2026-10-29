import { AMBER, GREEN } from "@/components/inventory/status-badges"
import { Badge } from "@/components/ui/badge"
import type { PurchaseOrderStatus } from "@/lib/purchase-orders"

/** Draft = still ours to edit, sent = waiting for delivery (amber), received = done (emerald). */
export function OrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  if (status === "draft") return <Badge variant="outline">Draft</Badge>
  return (
    <Badge variant="secondary" className={status === "sent" ? AMBER : GREEN}>
      {status === "sent" ? "Sent" : "Received"}
    </Badge>
  )
}
