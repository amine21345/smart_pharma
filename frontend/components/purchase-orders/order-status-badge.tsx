import { Badge } from "@/components/ui/badge"
import type { TransferStatus } from "@/lib/organizations"
import type { PurchaseOrderStatus } from "@/lib/purchase-orders"

/** Draft = still ours to edit, sent = waiting for delivery (warning), received = done (success). */
export function OrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  if (status === "draft") return <Badge variant="outline">Draft</Badge>
  return <Badge variant={status === "sent" ? "warning" : "success"}>{status === "sent" ? "Sent" : "Received"}</Badge>
}

const TRANSFER = {
  requested: ["outline", "Requested"],
  shipped: ["warning", "Shipped"],
  received: ["success", "Received"],
  cancelled: ["neutral", "Cancelled"],
} as const

/** Phase 15 transfer between locations: shipped = on the way (warning), received = done (success). */
export function TransferStatusBadge({ status }: { status: TransferStatus }) {
  const [variant, label] = TRANSFER[status]
  return <Badge variant={variant}>{label}</Badge>
}
