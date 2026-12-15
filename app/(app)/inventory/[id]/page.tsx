import { ArrowLeftRight, Boxes, CalendarClock, ChartColumn, Gauge, History, Package, Tag, TrendingUp, Truck } from "lucide-react"
import { Suspense } from "react"
import { StatCard, StatCardSkeleton } from "@/components/dashboard/stat-card"
import { EmptyState } from "@/components/empty-state"
import { ForecastCard } from "@/components/forecast/forecast-card"
import { BackLink, PageHeader } from "@/components/page-header"
import { DeleteMedicineDialog, MedicineDialog } from "@/components/inventory/medicine-dialogs"
import { StatusBadges } from "@/components/inventory/status-badges"
import {
  BatchDialog,
  LocationDialog,
  ReceiveStockDialog,
  RecallDialog,
  WriteOffDialog,
} from "@/components/inventory/stock-dialogs"
import { SalesChart } from "@/components/sales/sales-chart"
import { NewSaleDialog } from "@/components/sales/sales-dialogs"
import { ANOMALY_LABELS, getAnomalies } from "@/lib/anomalies"
import { ApiError } from "@/lib/api"
import { salesSummary } from "@/lib/sales"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { getMedicine } from "@/lib/inventory"
import {
  MOVEMENT_CATEGORIES,
  addDays,
  daysBetween,
  expiresIn,
  formatMoney,
  formatQty,
  medicineStatus,
  today,
} from "@/lib/stock"

export default function MedicinePage({ params }: PageProps<"/inventory/[id]">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <BackLink href="/inventory">Inventory</BackLink>
      <Suspense
        fallback={
          <div className="flex flex-col gap-6">
            <Skeleton className="h-14 w-full max-w-lg rounded-xl" />
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <StatCardSkeleton key={i} />
              ))}
            </div>
            <Skeleton className="h-96 w-full rounded-xl" />
          </div>
        }
      >
        <MedicineDetail params={params} />
      </Suspense>
    </div>
  )
}

async function MedicineDetail({ params }: { params: PageProps<"/inventory/[id]">["params"] }) {
  const { id } = await params
  const [m, pharmacy] = await Promise.all([getMedicine(id), getCurrentPharmacy()])
  const now = today(pharmacy.timezone)
  const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: pharmacy.timezone })
  const canManage = pharmacy.role !== "staff" // adjust, delete, prices; the backend enforces this too
  const money = (n: number | null | undefined) => formatMoney(n, pharmacy.currency)
  const expiryDays = m.nearestExpiry ? daysBetween(now, m.nearestExpiry) : null

  return (
    <>
      <PageHeader
        title={m.name}
        description={
          [
            m.genericName,
            m.strength,
            m.form,
            m.atcCode && `ATC ${m.atcCode}`,
            m.gtin && `Barcode ${m.gtin}`,
            m.packSize > 1 && `${m.packSize} units per pack, sold by ${m.sellBy}`,
            m.prescriptionRequired && "Prescription required",
          ]
            .filter(Boolean)
            .join(" · ") || "No details"
        }
        actions={
          <>
            <NewSaleDialog medicines={[{ id: m.id, name: m.name, stock: m.stock, priced: m.sellingPrice != null }]} defaultMedicineId={m.id} />
            <ReceiveStockDialog medicineId={m.id} gtin={m.gtin} today={now} />
            <MedicineDialog medicine={m} canPrice={canManage} />
            {canManage && <DeleteMedicineDialog medicine={m} />}
          </>
        }
      >
        <div className="mt-3">
          <StatusBadges statuses={medicineStatus(m, pharmacy.expiryWarningDays, now)} />
        </div>
      </PageHeader>

      <section aria-label="Key figures" className="grid grid-cols-2 gap-4 *:min-w-0 md:grid-cols-3">
        <StatCard
          icon={Package}
          label="In stock"
          value={formatQty(m.stock)}
          note={m.stock === 0 ? "nothing left to sell" : m.stock < m.minStock ? `${formatQty(m.minStock - m.stock)} below the minimum` : "usable units"}
          tone={m.stock === 0 ? "destructive" : m.stock < m.minStock ? "warning" : "default"}
        />
        <StatCard icon={Gauge} label="Minimum" value={formatQty(m.minStock)} note="low-stock alert below this" />
        <StatCard
          icon={CalendarClock}
          label="Nearest expiry"
          value={<span className="max-sm:text-xl">{m.nearestExpiry ?? "—"}</span>}
          note={
            expiryDays == null
              ? "no batch in stock"
              : expiryDays < 0
                ? "expired, still on the shelf"
                : expiryDays === 0
                  ? "expires today"
                  : `in ${expiryDays} day${expiryDays === 1 ? "" : "s"}`
          }
          tone={expiryDays == null ? "default" : expiryDays < 0 ? "destructive" : expiryDays <= pharmacy.expiryWarningDays ? "warning" : "default"}
        />
        <StatCard
          icon={Truck}
          label="Lead time"
          value={`${m.leadTimeDays} days`}
          note={`safety stock ${m.safetyStock == null ? "auto" : formatQty(Number(m.safetyStock))}`}
        />
        <StatCard
          icon={Tag}
          label={m.packSize > 1 ? "Price per pack" : "Price"}
          value={<span className="max-sm:text-xl">{m.sellingPrice == null ? "Not priced" : money(m.sellingPrice)}</span>}
          note={m.sellingPrice == null ? "can’t be sold until priced" : `tax ${m.taxRate}%`}
          tone={m.sellingPrice == null ? "warning" : "default"}
        />
        <StatCard
          icon={TrendingUp}
          label="Margin per unit"
          value={<span className="max-sm:text-xl">{m.margin ? money(m.margin.amount) : "—"}</span>}
          note={
            m.margin
              ? `${m.margin.percent == null ? "" : `${m.margin.percent}% · `}excl. tax`
              : m.sellingPrice != null
                ? "shows once a batch has a unit cost"
                : "needs a price"
          }
        />
      </section>

      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <ForecastCard medicineId={m.id} now={now} />
      </Suspense>

      <Card>
        <CardHeader>
          <CardTitle>Units sold per week, last 12 months</CardTitle>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-64 w-full rounded-xl" />}>
            <WeeklySales medicineId={m.id} from={addDays(now, -365)} />
          </Suspense>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Batches</CardTitle>
          <CardDescription>Adjust, write off, return or recall one batch at a time.</CardDescription>
        </CardHeader>
        <CardContent>
          {m.batches.length === 0 ? (
            <EmptyState icon={Boxes} title="No batches yet" description="Use “Receive stock” to add one." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Batch</TableHead>
                  <TableHead>Expiry</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Received</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {m.batches.map((b) => {
                  const days = daysBetween(now, b.expiryDate)
                  return (
                    <TableRow key={b.id} className={b.quantity === 0 ? "text-muted-foreground" : undefined}>
                      <TableCell className="font-mono text-xs">{b.batchNumber}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 tabular-nums">
                          {b.expiryDate}
                          {b.quantity > 0 && (b.expired || days <= pharmacy.expiryWarningDays) && (
                            <StatusBadges statuses={[expiresIn(b.expired ? -1 : days)]} />
                          )}
                          {b.recalledAt && <StatusBadges statuses={[{ label: "Recalled", tone: "red" }]} />}
                        </div>
                        {b.recallNote && <p className="text-xs text-muted-foreground">{b.recallNote}</p>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatQty(b.quantity)}</TableCell>
                      <TableCell className="text-right tabular-nums">{b.unitCost == null ? "—" : money(Number(b.unitCost))}</TableCell>
                      <TableCell>
                        <LocationDialog batch={b} />
                      </TableCell>
                      <TableCell>{dateTime.format(new Date(b.receivedAt))}</TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-2">
                          {canManage && <BatchDialog kind="adjust" batch={b} />}
                          {canManage && (
                            <WriteOffDialog batch={b} defaultCategory={b.recalledAt ? "recalled" : b.expired ? "expired" : "damaged"} />
                          )}
                          <BatchDialog kind="return" batch={b} />
                          {canManage && <RecallDialog batch={b} />}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Price history</CardTitle>
        </CardHeader>
        <CardContent>
          {m.priceHistory.length === 0 ? (
            <EmptyState icon={Tag} title="No price set yet" description="Use “Edit” to set a selling price." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead className="text-right">Price</TableHead>
                  <TableHead className="text-right">Tax</TableHead>
                  <TableHead>By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {m.priceHistory.map((c) => (
                  <TableRow key={c.changedAt}>
                    <TableCell>{dateTime.format(new Date(c.changedAt))}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.oldPrice === c.newPrice ? money(c.newPrice) : `${money(c.oldPrice)} → ${money(c.newPrice)}`}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.oldTaxRate === c.newTaxRate || c.oldTaxRate == null ? `${c.newTaxRate}%` : `${c.oldTaxRate}% → ${c.newTaxRate}%`}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{c.userName ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent movements</CardTitle>
        </CardHeader>
        <CardContent>
          {m.movements.length === 0 ? (
            <EmptyState icon={ArrowLeftRight} title="No stock movements yet" description="Receiving, selling and write-offs show up here." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {m.movements.map((mv) => (
                  <TableRow key={mv.id}>
                    <TableCell>{dateTime.format(new Date(mv.createdAt))}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{mv.type}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{mv.batchNumber}</TableCell>
                    <TableCell className={`text-right tabular-nums ${mv.quantity < 0 ? "text-destructive" : ""}`}>
                      {mv.quantity > 0 ? "+" : ""}
                      {formatQty(mv.quantity)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {[mv.category && MOVEMENT_CATEGORIES[mv.category], mv.reason].filter(Boolean).join(" · ") || "—"}
                    </TableCell>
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

/** Monday of the date's week: the summary's week buckets start on Monday. */
const weekOf = (date: string) => addDays(date, -((new Date(date).getUTCDay() + 6) % 7))

async function WeeklySales({ medicineId, from }: { medicineId: string; from: string }) {
  let data, anomalies
  try {
    ;[data, anomalies] = await Promise.all([salesSummary(medicineId, "week", from), getAnomalies({ medicineId, from })])
  } catch (err) {
    if (err instanceof ApiError) return <EmptyState icon={History} title="Sales history is unavailable" description="The sales service didn’t answer. Reload the page to try again." />
    throw err
  }
  if (data.length === 0) return <EmptyState icon={ChartColumn} title="No sales in the last 12 months" description="Sell it at the POS or import past sales to see the trend." />
  // Days flagged "worth checking" (dismissed ones left out) mark their week.
  const marks: Record<string, string[]> = {}
  for (const a of anomalies.filter((a) => a.status !== "dismissed"))
    (marks[weekOf(a.date)] ??= []).push(`${a.date} · ${ANOMALY_LABELS[a.type]}${a.status === "checked" ? " (checked)" : ""}: ${a.details.reason}`)
  return (
    <>
      <SalesChart data={data} color="var(--chart-2)" marks={marks} />
      {Object.keys(marks).length > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">Amber weeks have a day worth checking; hover a bar to see why.</p>
      )}
    </>
  )
}
