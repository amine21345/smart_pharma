import { ArrowLeftRight, Building, Truck } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { EmptyState } from "@/components/empty-state"
import { CancelTransferDialog, ReceiveTransferDialog, ShipTransferDialog } from "@/components/organization/org-dialogs"
import { PageHeader } from "@/components/page-header"
import { OrderStatusBadge, TransferStatusBadge } from "@/components/purchase-orders/order-status-badge"
import { DeleteSupplierDialog, SupplierDialog, SupplierProductsDialog } from "@/components/purchase-orders/purchase-order-dialogs"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { listAllMedicines } from "@/lib/inventory"
import { listTransfers } from "@/lib/organizations"
import { PO_STATUSES, type PurchaseOrderStatus, listPurchaseOrders, listSupplierProducts, listSuppliers } from "@/lib/purchase-orders"
import { formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Purchase orders · SmartPharma" }


const LABELS: Record<PurchaseOrderStatus, string> = { draft: "Drafts", sent: "Sent", received: "Received" }

export default function PurchaseOrdersPage({ searchParams }: PageProps<"/purchase-orders">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <PageHeader
        title="Purchase orders"
        description={
          <>
            Drafts are filled from{" "}
            <Link href="/replenishment" className="underline underline-offset-4 hover:text-foreground">
              Replenishment
            </Link>
            . Mark an order as sent once it’s placed, and receive it when the delivery arrives.
          </>
        }
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[3.75rem] w-full rounded-xl" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
        }
      >
        <Orders searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-48 w-full rounded-xl" />}>
        <Transfers />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-48 w-full rounded-xl" />}>
        <Suppliers />
      </Suspense>
    </div>
  )
}

async function Orders({ searchParams }: { searchParams: PageProps<"/purchase-orders">["searchParams"] }) {
  const sp = await searchParams
  const status = PO_STATUSES.find((s) => s === sp.status) ?? "draft"
  const [orders, pharmacy] = await Promise.all([listPurchaseOrders(status), getCurrentPharmacy()])
  const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: pharmacy.timezone })
  const when = (iso: string | null) => (iso ? date.format(new Date(iso)) : "—")

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3 shadow-xs">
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
        <p className="ml-auto text-sm text-muted-foreground tabular-nums">
          {orders.length} {status} order{orders.length === 1 ? "" : "s"}
        </p>
      </div>

      {orders.length === 0 ? (
        <EmptyState
          framed
          icon={Truck}
          title={`No ${status} orders`}
          description={
            status === "draft"
              ? "Accept a suggestion in Replenishment to start one."
              : status === "sent"
                ? "Orders show up here once a draft is marked as sent."
                : "Orders show up here once a delivery is received."
          }
        />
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
              {status !== "draft" && <TableHead>Expected</TableHead>}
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
                  {o.organizationId && (
                    <Badge variant="outline" className="ml-2">
                      Group
                    </Badge>
                  )}
                  {o.note && <div className="max-w-xs truncate text-xs text-muted-foreground">{o.note}</div>}
                </TableCell>
                <TableCell>{o.supplierName ?? <span className="text-muted-foreground">No supplier</span>}</TableCell>
                <TableCell className="text-right tabular-nums">{o.itemCount}</TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(o.totalUnits)}</TableCell>
                <TableCell className="tabular-nums">{when(o.createdAt)}</TableCell>
                <TableCell className="tabular-nums">{when(o.sentAt)}</TableCell>
                {status !== "draft" && <TableCell className="tabular-nums">{when(o.expectedAt)}</TableCell>}
                <TableCell className="tabular-nums">{when(o.receivedAt)}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <OrderStatusBadge status={o.status} />
                    {o.late && (
                      <Badge variant="destructive">
                        Late
                      </Badge>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}

/** Phase 15: stock moved to and from the other pharmacies of the organization. Hidden for a single pharmacy. */
async function Transfers() {
  const pharmacy = await getCurrentPharmacy()
  if (!pharmacy.organizationId) return null
  const transfers = await listTransfers()
  const canAct = pharmacy.role !== "staff" // the backend enforces this too
  const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: pharmacy.timezone })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Transfers</CardTitle>
        <CardDescription>
          Requested from <Link href="/replenishment" className="underline underline-offset-4">Replenishment</Link> when another pharmacy
          of the organization can spare stock. The sender ships it out of one batch; the receiver gets the same batch number and expiry.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {transfers.length === 0 ? (
          <EmptyState icon={ArrowLeftRight} title="No transfers yet" description="Replenishment suggests one when another location can spare stock." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Medicine</TableHead>
                <TableHead>Direction</TableHead>
                <TableHead className="text-right">Units</TableHead>
                <TableHead>Batch</TableHead>
                <TableHead>Requested</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transfers.map((t) => {
                const outgoing = t.fromPharmacyId === pharmacy.id
                return (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">{t.medicineName}</TableCell>
                    <TableCell>{outgoing ? `To ${t.toPharmacyName}` : `From ${t.fromPharmacyName}`}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQty(t.quantity)}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {t.batchNumber ? `${t.batchNumber} · exp. ${t.expiryDate}` : "—"}
                    </TableCell>
                    <TableCell className="tabular-nums">{date.format(new Date(t.createdAt))}</TableCell>
                    <TableCell>
                      <TransferStatusBadge status={t.status} />
                    </TableCell>
                    <TableCell>
                      {canAct && (
                        <div className="flex justify-end gap-2">
                          {outgoing && t.status === "requested" && <ShipTransferDialog transfer={t} />}
                          {!outgoing && t.status === "shipped" && <ReceiveTransferDialog transfer={t} />}
                          {t.status === "requested" && <CancelTransferDialog transfer={t} />}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

async function Suppliers() {
  const [suppliers, pharmacy] = await Promise.all([listSuppliers(), getCurrentPharmacy()])
  const canManage = pharmacy.role !== "staff" // the backend enforces this too
  // ponytail: one catalog request per supplier; a pharmacy has a handful
  const [catalogs, medicines] = await Promise.all([
    Promise.all(suppliers.map((s) => listSupplierProducts(s.id))),
    canManage ? listAllMedicines() : [],
  ])
  return (
    <Card>
      <CardHeader>
        <CardTitle>Suppliers</CardTitle>
        <CardDescription>
          Who you order from, their prices and how reliably they deliver. Lead time = days from sent to received; on time =
          received by the expected day. Predicting delays needs about 50 received orders per supplier, so until then
          replenishment uses the measured median (from 3 received orders), else the promised lead time.
        </CardDescription>
        {canManage && (
          <CardAction>
            <SupplierDialog />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {suppliers.length === 0 ? (
          <EmptyState icon={Building} title="No suppliers yet" description={canManage ? "Use “Add supplier” to record who you order from and their prices." : "An owner or pharmacist adds the suppliers you order from."} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Email</TableHead>
                <TableHead className="text-right whitespace-normal">Orders received</TableHead>
                <TableHead className="text-right whitespace-normal">Median lead time</TableHead>
                <TableHead className="text-right">On time</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {suppliers.map((s, i) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="text-muted-foreground">{s.phone ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">{s.email ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.ordersReceived}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.medianLeadDays == null ? "—" : `${formatQty(s.medianLeadDays)} d`}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.onTimeRate == null ? "—" : `${Math.round(s.onTimeRate * 100)}%`}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-2">
                      <SupplierProductsDialog supplier={s} products={catalogs[i]} medicines={medicines} canManage={canManage} />
                      {canManage && (
                        <>
                          <SupplierDialog supplier={s} />
                          <DeleteSupplierDialog supplier={s} />
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
