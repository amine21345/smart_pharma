import type { Metadata } from "next"
import { CalendarClock, ChartColumn, type LucideIcon, PackageX, Pill, ShoppingCart, TrendingDown, Wallet } from "lucide-react"
import Link from "next/link"
import { connection } from "next/server"
import { Suspense } from "react"
import { runAnomalyCheck } from "@/app/actions"
import { ActionButton } from "@/components/action-button"
import { ResolveAnomalyDialog } from "@/components/dashboard/anomaly-dialog"
import { MovementsChart, TopSellersChart } from "@/components/dashboard/charts"
import { JobRunsCard } from "@/components/dashboard/job-runs-card"
import { PharmacySettingsDialog } from "@/components/dashboard/pharmacy-settings-dialog"
import { StatusBadges } from "@/components/inventory/status-badges"
import { SalesChart } from "@/components/sales/sales-chart"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { ANOMALY_LABELS, getAnomalies } from "@/lib/anomalies"
import { getCurrentPharmacy } from "@/lib/auth"
import { type Alert, getAlerts, getMovements, getStats, getTopSellers } from "@/lib/dashboard"
import { salesSummary } from "@/lib/sales"
import { type Status, addDays, expiresIn, formatMoney, formatQty, today } from "@/lib/stock"

export const metadata: Metadata = { title: "Dashboard · SmartPharma" }

const DAYS = 30
const MAX_ALERTS = 10

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6 py-6">
      <Suspense fallback={<Skeleton className="h-14 w-full" />}>
        <Header />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-52 w-full" />}>
        <Stats />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <WorthChecking />
      </Suspense>
      <Suspense fallback={null}>
        <JobRunsCard />
      </Suspense>
      <div className="grid gap-6 lg:grid-cols-2">
        <Suspense fallback={<Skeleton className="h-80 w-full" />}>
          <Alerts />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-80 w-full" />}>
          <TopSellers />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-80 w-full" />}>
          <DailySales />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-80 w-full" />}>
          <Movements />
        </Suspense>
      </div>
    </div>
  )
}

async function Header() {
  const pharmacy = await getCurrentPharmacy()
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-muted-foreground">
          {pharmacy.name}
          {pharmacy.address && ` · ${pharmacy.address}`}
        </p>
      </div>
      {pharmacy.role === "owner" && <PharmacySettingsDialog pharmacy={pharmacy} />}
    </div>
  )
}

async function Stats() {
  const [s, { currency }] = await Promise.all([getStats(), getCurrentPharmacy()])
  const value = s.inventoryValue
  const sales = (p: { sales: number; units: number }) => `${formatQty(p.units)} units · ${p.sales} sale${p.sales === 1 ? "" : "s"}`
  return (
    <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Stat icon={Pill} color="teal" label="Medicines" value={s.medicines} note={`${formatQty(s.unitsInStock)} units in stock`} href="/inventory" />
      <Stat
        icon={TrendingDown}
        color="amber"
        label="Low stock"
        value={s.lowStock}
        note="below their minimum"
        alert={s.lowStock > 0}
        href="/inventory?lowStock=true"
      />
      <Stat icon={PackageX} color="rose" label="Out of stock" value={s.outOfStock} note="no usable units left" alert={s.outOfStock > 0} />
      <Stat
        icon={CalendarClock}
        color={s.expired ? "rose" : "amber"}
        label="Expiring soon"
        value={s.expiringSoon}
        note={s.expired ? `batches within ${s.expiryWarningDays} days · ${s.expired} expired` : `batches within ${s.expiryWarningDays} days`}
        alert={s.expired + s.expiringSoon > 0}
      />
      <Stat
        icon={ShoppingCart}
        color="sky"
        label="Sales today"
        value={formatMoney(s.salesToday.revenue, currency)}
        note={sales(s.salesToday)}
        href="/sales"
      />
      <Stat
        icon={ChartColumn}
        color="violet"
        label="Sales, last 7 days"
        value={formatMoney(s.salesLast7Days.revenue, currency)}
        note={sales(s.salesLast7Days)}
        href="/sales"
      />
      <Stat
        icon={Wallet}
        color="emerald"
        label="Stock value"
        value={formatMoney(value.value, currency)}
        note={value.batchesWithoutCost ? `${value.batchesWithoutCost} batch${value.batchesWithoutCost === 1 ? "" : "es"} without a unit cost not counted` : "at unit cost"}
      />
    </dl>
  )
}

// Icon tile colors; the number itself turns the same color only when it's an alert worth seeing.
const COLORS = {
  teal: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
  amber: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  rose: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  sky: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  violet: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  emerald: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
}

function Stat({
  icon: Icon,
  color,
  label,
  value,
  note,
  alert,
  href,
}: {
  icon: LucideIcon
  color: keyof typeof COLORS
  label: string
  value: number | string // numbers are counts; money comes preformatted
  note: string
  alert?: boolean
  href?: string
}) {
  const tile = COLORS[color]
  const body = (
    <Card size="sm" className={href && "h-full transition-colors hover:bg-muted/50"}>
      <CardContent className="flex items-start gap-3">
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${tile}`}>
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className={`text-2xl font-semibold tabular-nums ${alert ? tile.split(" ").slice(1).join(" ") : ""}`}>{typeof value === "number" ? formatQty(value) : value}</dd>
          <dd className="text-xs text-muted-foreground">{note}</dd>
        </div>
      </CardContent>
    </Card>
  )
  return href ? <Link href={href}>{body}</Link> : body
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
    <Card>
      <CardHeader>
        <CardTitle>Alerts</CardTitle>
        <CardDescription>{alerts.length ? `${alerts.length} need attention, most urgent first` : "Nothing needs attention."}</CardDescription>
      </CardHeader>
      <CardContent>
        {alerts.length > 0 && (
          <ul className="flex flex-col gap-3 text-sm">
            {alerts.slice(0, MAX_ALERTS).map((a) => (
              <li key={`${a.type}-${a.orderId ?? ""}-${a.batchId ?? a.medicineId}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusBadges statuses={[alertStatus(a)]} />
                <Link href={`/inventory/${a.medicineId}`} className="font-medium underline-offset-4 hover:underline">
                  {a.medicineName}
                </Link>
                <span className="text-muted-foreground">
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
          <p className="mt-3 text-sm text-muted-foreground">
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
          <ul className="flex flex-col gap-3 text-sm">
            {open.slice(0, MAX_ALERTS).map((a) => (
              <li key={a.id} className="flex flex-wrap items-start gap-x-2 gap-y-1">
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
          {open.length > MAX_ALERTS && <p className="mt-3 text-sm text-muted-foreground">and {open.length - MAX_ALERTS} older ones</p>}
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
        {data.length ? <TopSellersChart data={data} /> : <p className="text-sm text-muted-foreground">No sales in the last {DAYS} days.</p>}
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
    <Card>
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
