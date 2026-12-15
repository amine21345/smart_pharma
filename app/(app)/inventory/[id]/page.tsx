import Link from "next/link"
import { Suspense } from "react"
import { ForecastCard } from "@/components/forecast/forecast-card"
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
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
      <Link href="/inventory" className="text-sm text-muted-foreground hover:underline">
        ← Inventory
      </Link>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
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

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{m.name}</h1>
          <StatusBadges statuses={medicineStatus(m, pharmacy.expiryWarningDays, now)} />
          <div className="ml-auto flex gap-2">
            <NewSaleDialog medicines={[{ id: m.id, name: m.name, stock: m.stock, priced: m.sellingPrice != null }]} defaultMedicineId={m.id} />
            <ReceiveStockDialog medicineId={m.id} gtin={m.gtin} today={now} />
            <MedicineDialog medicine={m} canPrice={canManage} />
            {canManage && <DeleteMedicineDialog medicine={m} />}
          </div>
        </div>
        <p className="text-muted-foreground">
          {[
            m.genericName,
            m.strength,
            m.form,
            m.atcCode && `ATC ${m.atcCode}`,
            m.gtin && `Barcode ${m.gtin}`,
            m.packSize > 1 && `${m.packSize} units per pack, sold by ${m.sellBy}`,
            m.prescriptionRequired && "Prescription required",
          ]
            .filter(Boolean)
            .join(" · ") || "No details"}
        </p>
        <dl className="mt-2 flex flex-wrap gap-8">
          <Stat label="In stock" value={formatQty(m.stock)} />
          <Stat label="Minimum" value={String(m.minStock)} />
          <Stat label="Nearest expiry" value={m.nearestExpiry ?? "—"} />
          <Stat label="Lead time" value={`${m.leadTimeDays} days`} />
          <Stat label="Safety stock" value={m.safetyStock == null ? "Auto" : formatQty(Number(m.safetyStock))} />
          <Stat label={m.packSize > 1 ? "Price per pack" : "Price"} value={m.sellingPrice == null ? "Not priced" : money(m.sellingPrice)} />
          <Stat label="Tax" value={`${m.taxRate}%`} />
          <Stat
            label="Margin per unit (excl. tax)"
            value={m.margin ? `${money(m.margin.amount)}${m.margin.percent == null ? "" : ` · ${m.margin.percent}%`}` : "—"}
          />
        </dl>
        {m.sellingPrice != null && !m.margin && (
          <p className="text-sm text-muted-foreground">Margin shows once a batch is received with a unit cost.</p>
        )}
      </div>

      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ForecastCard medicineId={m.id} now={now} />
      </Suspense>

      <Card>
        <CardHeader>
          <CardTitle>Units sold per week, last 12 months</CardTitle>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <WeeklySales medicineId={m.id} from={addDays(now, -365)} />
          </Suspense>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Batches</CardTitle>
        </CardHeader>
        <CardContent>
          {m.batches.length === 0 ? (
            <p className="text-sm text-muted-foreground">No batches yet. Use “Receive stock” to add one.</p>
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
                        <div className="flex flex-wrap justify-end gap-2">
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
            <p className="text-sm text-muted-foreground">No price set yet.</p>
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
            <p className="text-sm text-muted-foreground">No stock movements yet.</p>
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
    if (err instanceof ApiError) return <p className="text-sm text-muted-foreground">Sales history is unavailable right now.</p>
    throw err
  }
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No sales in the last 12 months.</p>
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  )
}
