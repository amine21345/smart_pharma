import type { Metadata } from "next"
import { CalendarClock, ChartColumn, CircleCheck, PackageX, Pill, ShoppingCart, TrendingDown, Wallet } from "lucide-react"
import Link from "next/link"
import { connection } from "next/server"
import { Suspense } from "react"
import { runAnomalyCheck } from "@/app/actions"
import { ActionButton } from "@/components/action-button"
import { ResolveAnomalyDialog } from "@/components/dashboard/anomaly-dialog"
import { MovementsChart, TopSellersChart } from "@/components/dashboard/charts"
import { JobRunsCard } from "@/components/dashboard/job-runs-card"
import { EmailDigestDialog, PharmacySettingsDialog } from "@/components/dashboard/pharmacy-settings-dialog"
import { StatCard, StatCardSkeleton } from "@/components/dashboard/stat-card"
import { StatusBadges } from "@/components/inventory/status-badges"
import { PageHeader } from "@/components/page-header"
import { SalesChart } from "@/components/sales/sales-chart"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { ANOMALY_LABELS, getAnomalies } from "@/lib/anomalies"
import { getCurrentPharmacy } from "@/lib/auth"
import { type Alert, getAlerts, getMovements, getStats, getTopSellers } from "@/lib/dashboard"
import { salesSummary } from "@/lib/sales"
import { type Status, addDays, expiresIn, formatMoney, formatQty, today } from "@/lib/stock"

export const metadata: Metadata = { title: "Dashboard · SmartPharma" }

const DAYS = 30
const MAX_ALERTS = 10

const CardSkeleton = ({ className = "h-80" }: { className?: string }) => <Skeleton className={`w-full rounded-xl ${className}`} />

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6 py-6">
      <Suspense fallback={<Skeleton className="h-14 w-full max-w-lg" />}>
        <Header />
      </Suspense>
      <Suspense
        fallback={
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {Array.from({ length: 7 }, (_, i) => (
              <StatCardSkeleton key={i} />
            ))}
          </div>
        }
      >
        <Stats />
      </Suspense>
      <div className="grid gap-6 *:min-w-0 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Suspense fallback={<CardSkeleton />}>
            <DailySales />
          </Suspense>
        </div>
        <Suspense fallback={<CardSkeleton />}>
          <Alerts />
        </Suspense>
      </div>
      <div className="grid gap-6 *:min-w-0 lg:grid-cols-2">
        <Suspense fallback={<CardSkeleton />}>
          <TopSellers />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <Movements />
        </Suspense>
      </div>
      {/* Job runs are owner-only; alone, "Worth checking" takes the full width. */}
      <div className="grid items-start gap-6 *:min-w-0 lg:grid-cols-2 lg:*:only:col-span-2">
        <Suspense fallback={<CardSkeleton className="h-32" />}>
          <WorthChecking />
        </Suspense>
        <Suspense fallback={null}>
          <JobRunsCard />
        </Suspense>
      </div>
    </div>
  )
}

async function Header() {
  const pharmacy = await getCurrentPharmacy()
  return (
    <PageHeader
      title="Dashboard"
      description={
        <>
          {pharmacy.name}
          {pharmacy.address && ` · ${pharmacy.address}`}
        </>
      }
      actions={
        <>
          {/* every member, staff included, can opt in to the digest */}
          <EmailDigestDialog pharmacy={pharmacy} />
          {pharmacy.role === "owner" && <PharmacySettingsDialog pharmacy={pharmacy} />}
        </>
      }
    />
  )
}

async function Stats() {
  const [s, { currency }] = await Promise.all([getStats(), getCurrentPharmacy()])
  const value = s.inventoryValue
  const sales = (p: { sales: number; units: number }) => `${formatQty(p.units)} units · ${p.sales} sale${p.sales === 1 ? "" : "s"}`
  return (
    <section aria-label="Key figures" className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard icon={Pill} label="Medicines" value={formatQty(s.medicines)} note={`${formatQty(s.unitsInStock)} units in stock`} href="/inventory" />
        <StatCard
          icon={TrendingDown}
          label="Low stock"
          value={formatQty(s.lowStock)}
          note="below their minimum"
          tone={s.lowStock > 0 ? "warning" : "default"}
          href="/inventory?lowStock=true"
        />
        <StatCard
          icon={PackageX}
          label="Out of stock"
          value={formatQty(s.outOfStock)}
          note="no usable units left"
          tone={s.outOfStock > 0 ? "destructive" : "default"}
        />
        <StatCard
          icon={CalendarClock}
          label="Expiring soon"
          value={formatQty(s.expiringSoon)}
          note={s.expired ? `batches within ${s.expiryWarningDays} days · ${s.expired} expired` : `batches within ${s.expiryWarningDays} days`}
          tone={s.expired ? "destructive" : s.expiringSoon > 0 ? "warning" : "default"}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard icon={ShoppingCart} label="Sales today" value={formatMoney(s.salesToday.revenue, currency)} note={sales(s.salesToday)} href="/sales" />
        <StatCard
          icon={ChartColumn}
          label="Sales, last 7 days"
          value={formatMoney(s.salesLast7Days.revenue, currency)}
          note={sales(s.salesLast7Days)}
          href="/sales"
        />
        <StatCard
          icon={Wallet}
          label="Stock value"
          value={formatMoney(value.value, currency)}
          note={value.batchesWithoutCost ? `${value.batchesWithoutCost} batch${value.batchesWithoutCost === 1 ? "" : "es"} without a unit cost not counted` : "at unit cost"}
        />
      </div>
    </section>
  )
}

function alertStatus(a: Alert): Status {
  if (a.type === "out_of_stock") return { label: "Out of stock", tone: "red" }
  if (a.type === "low_stock") return { label: "Low stock", tone: "amber" }
  if (a.type === "recalled") return { label: "Recalled", tone: "red" }
  if (a.type === "late_order") return { label: "Order late", tone: "amber" }
  return expiresIn(a.type === "expired" ? -1 : (a.days ?? 0))
}

async function Alerts() {
  const alerts = await getAlerts()
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Alerts</CardTitle>
        <CardDescription>{alerts.length ? `${alerts.length} need attention, most urgent first` : "Stock, expiry and late orders"}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        {alerts.length === 0 ? (
          <Empty className="p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleCheck />
              </EmptyMedia>
              <EmptyTitle>All clear</EmptyTitle>
              <EmptyDescription>Nothing is low, out of stock, expiring or late.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="-my-2.5 divide-y text-sm">
            {alerts.slice(0, MAX_ALERTS).map((a) => (
              <li key={`${a.type}-${a.orderId ?? ""}-${a.batchId ?? a.medicineId}`} className="flex flex-col gap-1 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <Link href={`/inventory/${a.medicineId}`} className="min-w-0 truncate font-medium underline-offset-4 hover:underline">
                    {a.medicineName}
                  </Link>
                  <span className="shrink-0">
                    <StatusBadges statuses={[alertStatus(a)]} />
                  </span>
                </div>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {a.type === "late_order" ? (
                    <>
                      {formatQty(a.quantity ?? 0)} units on{" "}
                      <Link href={`/purchase-orders/${a.orderId}`} className="underline underline-offset-4">
                        order #{a.orderId?.slice(0, 8)}
                      </Link>
                      {a.supplierName && ` from ${a.supplierName}`} · expected {a.expectedDate}, {a.days} day{a.days === 1 ? "" : "s"} late
                    </>
                  ) : a.type === "recalled"
                    ? `batch ${a.batchNumber} · ${formatQty(a.quantity ?? 0)} units to write off or return${a.recallNote ? ` · ${a.recallNote}` : ""}`
                    : a.batchId
                    ? `batch ${a.batchNumber} · ${formatQty(a.quantity ?? 0)} units · ${a.expiryDate}`
                    : `${formatQty(a.stock ?? 0)} in stock, minimum ${a.minStock}`}
                </span>
              </li>
            ))}
          </ul>
        )}
        {alerts.length > MAX_ALERTS && (
          <p className="mt-4 text-sm text-muted-foreground">
            and {alerts.length - MAX_ALERTS} more in <Link href="/inventory" className="underline underline-offset-4">Inventory</Link>
          </p>
        )}
      </CardContent>
    </Card>
  )
}

async function WorthChecking() {
  const [open, pharmacy] = await Promise.all([getAnomalies({ status: "open" }), getCurrentPharmacy()])
  const canResolve = pharmacy.role !== "staff" // the backend enforces this too
  return (
    <Card>
      <CardHeader>
        <CardTitle>Worth checking</CardTitle>
        <CardDescription>
          {open.length ? `${open.length} unusual day${open.length === 1 ? "" : "s"} in sales or stock. ` : "Nothing unusual found. "}
          A prompt to take a look, not proof that anything is wrong.
        </CardDescription>
        {canResolve && (
          <CardAction>
            <ActionButton action={runAnomalyCheck} label="Run check" pendingLabel="Checking…" />
          </CardAction>
        )}
      </CardHeader>
      {open.length > 0 && (
        <CardContent>
          <ul className="-my-3 divide-y text-sm">
            {open.slice(0, MAX_ALERTS).map((a) => (
              <li key={a.id} className="flex flex-wrap items-start gap-x-2 gap-y-1 py-3">
                <StatusBadges statuses={[{ label: ANOMALY_LABELS[a.type], tone: "amber" }]} />
                {a.medicineId ? (
                  <Link href={`/inventory/${a.medicineId}`} className="font-medium underline-offset-4 hover:underline">
                    {a.medicineName}
                  </Link>
                ) : (
                  <span className="font-medium">Whole pharmacy</span>
                )}
                <span className="tabular-nums text-muted-foreground">{a.date}</span>
                {canResolve && (
                  <span className="ml-auto">
                    <ResolveAnomalyDialog
                      anomaly={{ id: a.id, title: `${ANOMALY_LABELS[a.type]} · ${a.medicineName ?? "Whole pharmacy"} · ${a.date}`, reason: a.details.reason }}
                    />
                  </span>
                )}
                <p className="w-full text-muted-foreground">{a.details.reason}</p>
              </li>
            ))}
          </ul>
          {open.length > MAX_ALERTS && <p className="mt-4 text-sm text-muted-foreground">and {open.length - MAX_ALERTS} older ones</p>}
        </CardContent>
      )}
    </Card>
  )
}

async function TopSellers() {
  const data = await getTopSellers(DAYS, 8)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top sellers</CardTitle>
        <CardDescription>Units sold, last {DAYS} days</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length ? (
          <TopSellersChart data={data} />
        ) : (
          <Empty className="h-72">
            <EmptyHeader>
              <EmptyTitle>No sales yet</EmptyTitle>
              <EmptyDescription>Nothing was sold in the last {DAYS} days.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </CardContent>
    </Card>
  )
}

/** Every day of the window, today included; the API leaves out days without data. */
function lastDays(now: string) {
  return Array.from({ length: DAYS }, (_, i) => addDays(now, i - DAYS + 1))
}

async function DailySales() {
  await connection() // today() must run per request, not in the prerendered shell
  const now = today((await getCurrentPharmacy()).timezone)
  const sold = new Map((await salesSummary(undefined, "day", addDays(now, -DAYS + 1))).map((p) => [p.period, p.units]))
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Sales</CardTitle>
        <CardDescription>Units sold per day, last {DAYS} days (app and imported)</CardDescription>
      </CardHeader>
      <CardContent>
        <SalesChart groupBy="day" data={lastDays(now).map((period) => ({ period, units: sold.get(period) ?? 0 }))} />
      </CardContent>
    </Card>
  )
}

async function Movements() {
  const moves = new Map((await getMovements(DAYS)).map((m) => [m.date, m]))
  const now = today((await getCurrentPharmacy()).timezone)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stock in and out</CardTitle>
        <CardDescription>Units per day, last {DAYS} days. Imported sales history doesn’t change stock, so it isn’t counted.</CardDescription>
      </CardHeader>
      <CardContent>
        <MovementsChart data={lastDays(now).map((date) => moves.get(date) ?? { date, in: 0, out: 0 })} />
      </CardContent>
    </Card>
  )
}
