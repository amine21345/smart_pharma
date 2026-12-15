import Link from "next/link"
import { Suspense } from "react"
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
      <Link href="/purchase-orders" className="text-sm text-muted-foreground hover:underline">
        ← Purchase orders
      </Link>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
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
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-mono text-2xl font-semibold">Order #{o.id.slice(0, 8)}</h1>
          <OrderStatusBadge status={o.status} />
          {group && <Badge variant="outline">Group order</Badge>}
          <div className="ml-auto flex gap-2">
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
                  items={await withGtin(receiveItems)}
                  today={today(pharmacy.timezone)}
                />
                <ReceiveOrderDialog orderId={o.id} items={receiveItems} today={today(pharmacy.timezone)} />
              </>
            )}
          </div>
        </div>
        {o.note && <p className="text-muted-foreground">{o.note}</p>}
        <dl className="mt-2 flex flex-wrap gap-8">
          <Stat label="Supplier" value={o.supplierName ?? "No supplier"} />
          <Stat label="Units" value={formatQty(o.totalUnits)} />
          <Stat label="Created" value={when(o.createdAt)} />
          <Stat label="Sent" value={when(o.sentAt)} />
          {o.status !== "draft" && <Stat label={o.late ? "Expected (late)" : "Expected"} value={when(o.expectedAt)} />}
          <Stat label="Received" value={when(o.receivedAt)} />
        </dl>
        {group && (
          <p className="text-sm text-muted-foreground">
            Delivery split: {[...split].map(([name, units]) => `${name} ${formatQty(units)} units`).join(" · ")}. Receiving puts each line into its own
            pharmacy’s stock.
          </p>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
        </CardHeader>
        <CardContent>
          {o.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No items. Add some from Replenishment, or delete this draft.</p>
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  )
}
