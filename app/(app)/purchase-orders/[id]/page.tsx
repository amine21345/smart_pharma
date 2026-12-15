import { Building, CalendarClock, Package, PackageCheck, Send } from "lucide-react"
import Link from "next/link"
import { Suspense } from "react"
import { StatCard, StatCardSkeleton } from "@/components/dashboard/stat-card"
import { EmptyState } from "@/components/empty-state"
import { BackLink, PageHeader } from "@/components/page-header"
import { OrderStatusBadge } from "@/components/purchase-orders/order-status-badge"
import { ReceiveDeliveryDialog } from "@/components/purchase-orders/receive-delivery-dialog"
import {
  DeleteOrderDialog,
  EditItemDialog,
  EditOrderDialog,
  ReceiveOrderDialog,
  RemoveItemDialog,
  SendOrderDialog,
} from "@/components/purchase-orders/purchase-order-dialogs"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { listAllMedicines } from "@/lib/inventory"
import { getPurchaseOrder, listSuppliers } from "@/lib/purchase-orders"
import { formatQty, today } from "@/lib/stock"

export default function PurchaseOrderPage({ params }: PageProps<"/purchase-orders/[id]">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <BackLink href="/purchase-orders">Purchase orders</BackLink>
      <Suspense
        fallback={
          <div className="flex flex-col gap-6">
            <Skeleton className="h-14 w-full max-w-lg rounded-xl" />
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <StatCardSkeleton key={i} />
              ))}
            </div>
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
        }
      >
        <OrderDetail params={params} />
      </Suspense>
    </div>
  )
}


async function OrderDetail({ params }: { params: PageProps<"/purchase-orders/[id]">["params"] }) {
  const { id } = await params
  const [o, pharmacy, suppliers] = await Promise.all([getPurchaseOrder(id), getCurrentPharmacy(), listSuppliers()])
  const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: pharmacy.timezone })
  const when = (iso: string | null) => (iso ? dateTime.format(new Date(iso)) : "—")
  const draft = o.status === "draft"
  const received = o.status === "received"
  const canSend = pharmacy.role !== "staff" // the backend enforces this too
  const group = !!o.organizationId
  // Group order (phase 15): each line is delivered to its own pharmacy; say which in the receive dialogs
  const receiveItems = group ? o.items.map((i) => ({ ...i, medicineName: `${i.medicineName} → ${i.pharmacyName}` })) : o.items
  const split = new Map<string, number>()
  for (const i of o.items) split.set(i.pharmacyName, (split.get(i.pharmacyName) ?? 0) + i.quantity)

  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono">Order #{o.id.slice(0, 8)}</span>
            <OrderStatusBadge status={o.status} />
            {o.late && <Badge variant="destructive">Late</Badge>}
            {group && <Badge variant="outline">Group order</Badge>}
          </span>
        }
        description={o.note ?? `${o.items.length} item${o.items.length === 1 ? "" : "s"}${o.supplierName ? ` from ${o.supplierName}` : ", no supplier yet"}`}
        actions={
          <>
            {draft && (
              <>
                <EditOrderDialog order={o} suppliers={suppliers} />
                {canSend && <SendOrderDialog orderId={o.id} disabled={o.items.length === 0} />}
                <DeleteOrderDialog orderId={o.id} />
              </>
            )}
            {o.status === "sent" && (
              <>
                <ReceiveDeliveryDialog
                  orderId={o.id}
                  // order items carry no barcode: scans and delivery files are matched on the medicine's GTIN
                  items={await withGtin(o.items.map((i) => ({ ...i, deliverTo: group ? i.pharmacyName : null })))}
                  today={today(pharmacy.timezone)}
                />
                <ReceiveOrderDialog orderId={o.id} items={receiveItems} today={today(pharmacy.timezone)} />
              </>
            )}
          </>
        }
      />

      <section aria-label="Order figures" className="grid grid-cols-2 gap-4 *:min-w-0 lg:grid-cols-4">
        <StatCard icon={Building} label="Supplier" value={<span className="text-xl">{o.supplierName ?? "No supplier"}</span>} note={draft && !o.supplierName ? "set it with “Edit order”" : undefined} tone={!o.supplierName && draft ? "warning" : "default"} />
        <StatCard icon={Package} label="Units" value={formatQty(o.totalUnits)} note={`${o.items.length} item${o.items.length === 1 ? "" : "s"}`} />
        <StatCard
          icon={Send}
          label={o.status === "draft" ? "Created" : "Sent"}
          value={<span className="text-xl">{o.status === "draft" ? when(o.createdAt) : when(o.sentAt)}</span>}
          note={o.status === "draft" ? "not sent yet" : `created ${when(o.createdAt)}`}
        />
        {received ? (
          <StatCard icon={PackageCheck} label="Received" value={<span className="text-xl">{when(o.receivedAt)}</span>} note={o.expectedAt ? `expected ${when(o.expectedAt)}` : undefined} />
        ) : (
          <StatCard
            icon={CalendarClock}
            label="Expected"
            value={<span className="text-xl">{when(o.expectedAt)}</span>}
            note={o.late ? "late: check with the supplier" : draft ? "set once sent" : "delivery due"}
            tone={o.late ? "destructive" : "default"}
          />
        )}
      </section>

      {group && (
        <p className="rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground shadow-xs">
          <span className="font-medium text-foreground">Delivery split:</span>{" "}
          {[...split].map(([name, units]) => `${name} ${formatQty(units)} units`).join(" · ")}. Receiving puts each line into its own
          pharmacy’s stock.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
        </CardHeader>
        <CardContent>
          {o.items.length === 0 ? (
            <EmptyState icon={Package} title="No items" description="Add some from Replenishment, or delete this draft." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Medicine</TableHead>
                  {group && <TableHead>Deliver to</TableHead>}
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  {received && (
                    <>
                      <TableHead className="text-right">Received</TableHead>
                      <TableHead>Batch</TableHead>
                      <TableHead>Expiry</TableHead>
                    </>
                  )}
                  {draft && (
                    <TableHead className="text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.items.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>
                      {i.pharmacyId === pharmacy.id ? (
                        <Link href={`/inventory/${i.medicineId}`} className="font-medium underline-offset-4 hover:underline">
                          {i.medicineName}
                        </Link>
                      ) : (
                        <span className="font-medium">{i.medicineName}</span> // another pharmacy's medicine: no page here
                      )}
                    </TableCell>
                    {group && <TableCell>{i.pharmacyName}</TableCell>}
                    <TableCell className="text-right tabular-nums">{formatQty(i.quantity)}</TableCell>
                    <TableCell className="text-right tabular-nums">{i.unitCost ?? "—"}</TableCell>
                    {received && (
                      <>
                        <TableCell className="text-right tabular-nums">
                          {i.receivedQuantity == null ? "—" : formatQty(i.receivedQuantity)}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{i.batchNumber ?? "—"}</TableCell>
                        <TableCell className="tabular-nums">{i.expiryDate ?? "—"}</TableCell>
                      </>
                    )}
                    {draft && (
                      <TableCell>
                        <div className="flex justify-end gap-2">
                          <EditItemDialog orderId={o.id} item={i} />
                          <RemoveItemDialog orderId={o.id} item={i} />
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}

async function withGtin<T extends { medicineId: string }>(items: T[]) {
  const gtin = new Map((await listAllMedicines()).map((m) => [m.id, m.gtin]))
  return items.map((i) => ({ ...i, gtin: gtin.get(i.medicineId) ?? null }))
}
