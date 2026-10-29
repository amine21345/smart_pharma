import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { OrderStatusBadge } from "@/components/purchase-orders/order-status-badge"
import { DeleteSupplierDialog, SupplierDialog } from "@/components/purchase-orders/purchase-order-dialogs"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { PO_STATUSES, type PurchaseOrderStatus, listPurchaseOrders, listSuppliers } from "@/lib/purchase-orders"
import { formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Purchase orders · SmartPharma" }

const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" })
const when = (iso: string | null) => (iso ? date.format(new Date(iso)) : "—")

const LABELS: Record<PurchaseOrderStatus, string> = { draft: "Drafts", sent: "Sent", received: "Received" }

export default function PurchaseOrdersPage({ searchParams }: PageProps<"/purchase-orders">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <div>
        <h1 className="text-2xl font-semibold">Purchase orders</h1>
        <p className="text-muted-foreground">
          Drafts are filled from <Link href="/replenishment" className="underline underline-offset-4">Replenishment</Link>. Mark an
          order as sent once it’s placed, and receive it when the delivery arrives.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Orders searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-48 w-full" />}>
        <Suppliers />
      </Suspense>
    </div>
  )
}

async function Orders({ searchParams }: { searchParams: PageProps<"/purchase-orders">["searchParams"] }) {
  const sp = await searchParams
  const status = PO_STATUSES.find((s) => s === sp.status) ?? "draft"
  const orders = await listPurchaseOrders(status)

  return (
    <div className="flex flex-col gap-4">
      <nav className="flex gap-1" aria-label="Order status">
        {PO_STATUSES.map((s) => (
          <Link
            key={s}
            href={`/purchase-orders?status=${s}`}
            aria-current={s === status ? "page" : undefined}
            className={buttonVariants({ variant: s === status ? "secondary" : "ghost", size: "sm" })}
          >
            {LABELS[s]}
          </Link>
        ))}
      </nav>

      {orders.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">
          {status === "draft" ? "No draft orders. Accept a suggestion in Replenishment to start one." : `No ${status} orders.`}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Order</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead className="text-right">Items</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Sent</TableHead>
              <TableHead>Received</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((o) => (
              <TableRow key={o.id}>
                <TableCell>
                  <Link href={`/purchase-orders/${o.id}`} className="font-mono font-medium underline-offset-4 hover:underline">
                    #{o.id.slice(0, 8)}
                  </Link>
                  {o.note && <div className="max-w-xs truncate text-xs text-muted-foreground">{o.note}</div>}
                </TableCell>
                <TableCell>{o.supplierName ?? <span className="text-muted-foreground">No supplier</span>}</TableCell>
                <TableCell className="text-right tabular-nums">{o.itemCount}</TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(o.totalUnits)}</TableCell>
                <TableCell className="tabular-nums">{when(o.createdAt)}</TableCell>
                <TableCell className="tabular-nums">{when(o.sentAt)}</TableCell>
                <TableCell className="tabular-nums">{when(o.receivedAt)}</TableCell>
                <TableCell>
                  <OrderStatusBadge status={o.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}

async function Suppliers() {
  const [suppliers, pharmacy] = await Promise.all([listSuppliers(), getCurrentPharmacy()])
  const canManage = pharmacy.role !== "staff" // the backend enforces this too
  return (
    <Card>
      <CardHeader>
        <CardTitle>Suppliers</CardTitle>
        <CardDescription>Who you order from. Pick one on a draft order, or when accepting a suggestion.</CardDescription>
        {canManage && (
          <CardAction>
            <SupplierDialog />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {suppliers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No suppliers yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Email</TableHead>
                {canManage && (
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {suppliers.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="text-muted-foreground">{s.phone ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">{s.email ?? "—"}</TableCell>
                  {canManage && (
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        <SupplierDialog supplier={s} />
                        <DeleteSupplierDialog supplier={s} />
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
  )
}
