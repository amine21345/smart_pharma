import { ArrowLeftRight, CalendarClock, CircleCheck, Package, PackageX, ShoppingCart } from "lucide-react"
import type { Metadata } from "next"
import Form from "next/form"
import Link from "next/link"
import { Suspense } from "react"
import { refreshForecasts, restoreSuggestion } from "@/app/(app)/replenishment/actions"
import { ActionButton } from "@/components/action-button"
import { StatCard, StatCardSkeleton } from "@/components/dashboard/stat-card"
import { EmptyState } from "@/components/empty-state"
import { StatusBadges } from "@/components/inventory/status-badges"
import { RequestTransferDialog } from "@/components/organization/org-dialogs"
import { PageHeader } from "@/components/page-header"
import { AcceptDialog, DismissDialog } from "@/components/replenishment/replenishment-dialogs"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { listSuppliers } from "@/lib/purchase-orders"
import { type Suggestion, listSuggestions } from "@/lib/replenishment"
import { type Status, addDays, formatQty, today } from "@/lib/stock"

export const metadata: Metadata = { title: "Replenishment · SmartPharma" }

const COLUMNS = 8
const SAFETY_SOURCE = {
  auto: "(auto: half of the 7-day forecast)",
  range: "(auto: forecast high estimate minus expected, over the lead time)",
  override: "(set on the medicine)",
} as const
const longDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })

export default function ReplenishmentPage({ searchParams }: PageProps<"/replenishment">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <PageHeader
        title="Replenishment"
        description="Suggestions from the latest saved forecasts. Nothing is ordered until you accept and send it."
        actions={<ActionButton action={refreshForecasts} label="Refresh forecasts" pendingLabel="Refreshing…" />}
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <StatCardSkeleton key={i} />
              ))}
            </div>
            <Skeleton className="h-[3.75rem] w-full rounded-xl" />
            <Skeleton className="h-96 w-full rounded-xl" />
          </div>
        }
      >
        <Suggestions searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

/** Counts over the suggestions still in play (dismissed ones left out), whatever the filter shows. */
function Summary({ suggestions }: { suggestions: Suggestion[] }) {
  const live = suggestions.filter((s) => !s.dismissed)
  const toOrder = live.filter((s) => s.suggestedQuantity > 0)
  const stockouts = live.filter((s) => s.stockout)
  const transfers = live.filter((s) => s.transfer)
  const expiry = live.filter((s) => s.expiryRisk.length > 0)
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
  return (
    <section aria-label="Summary" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <StatCard
        icon={ShoppingCart}
        label="To order"
        value={formatQty(toOrder.length)}
        note={toOrder.length ? `${formatQty(toOrder.reduce((n, s) => n + s.suggestedQuantity, 0))} units suggested` : "nothing below target"}
      />
      <StatCard
        icon={PackageX}
        label="Stockout risk"
        value={formatQty(stockouts.length)}
        note={stockouts.length ? "forecast to run out of usable stock" : "no stockout forecast"}
        tone={stockouts.length ? "destructive" : "default"}
      />
      <StatCard
        icon={ArrowLeftRight}
        label="Transfers"
        value={formatQty(transfers.length)}
        note={transfers.length ? `${plural(transfers.length, "medicine")} another location can spare` : "nothing to move between locations"}
      />
      <StatCard
        icon={CalendarClock}
        label="Expiry risk"
        value={formatQty(expiry.length)}
        note={expiry.length ? "medicines with stock likely to expire unsold" : "everything sells in time"}
        tone={expiry.length ? "warning" : "default"}
      />
    </section>
  )
}

/** Worth a look: something to order, or a flag. */
const needsAction = (s: Suggestion) => s.suggestedQuantity > 0 || !!s.transfer || !!s.stockout || s.expiryRisk.length > 0

function flags(s: Suggestion): Status[] {
  const out: Status[] = []
  if (s.stockout) out.push({ label: s.stockout.days === 0 ? "Out of stock" : `Runs out ${s.stockout.date}`, tone: "red" })
  if (s.expiryRisk.length) out.push({ label: "Expiry risk", tone: "amber" })
  return out
}

async function Suggestions({ searchParams }: { searchParams: PageProps<"/replenishment">["searchParams"] }) {
  const sp = await searchParams
  const showAll = sp.all === "true"
  const showDismissed = sp.dismissed === "true"
  const [suggestions, suppliers, pharmacy] = await Promise.all([listSuggestions(), listSuppliers(), getCurrentPharmacy()])
  const now = today(pharmacy.timezone)
  const canTransfer = pharmacy.role !== "staff" // the backend enforces this too
  const rows = suggestions.filter((s) => (showAll || needsAction(s)) && (showDismissed || !s.dismissed))
  const hidden = suggestions.filter((s) => s.dismissed).length

  return (
    <div className="flex flex-col gap-4">
      {suggestions.length > 0 && <Summary suggestions={suggestions} />}
      <Form action="/replenishment" className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-3 shadow-xs">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="all" value="true" defaultChecked={showAll} className="size-4 accent-primary" />
          All medicines
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="dismissed" value="true" defaultChecked={showDismissed} className="size-4 accent-primary" />
          Show dismissed{hidden > 0 && ` (${hidden})`}
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline" })}>
          Filter
        </button>
        <p className="ml-auto text-sm text-muted-foreground tabular-nums">
          {rows.length} of {suggestions.length} medicine{suggestions.length === 1 ? "" : "s"} shown
        </p>
      </Form>

      {rows.length === 0 ? (
        suggestions.length === 0 ? (
          <EmptyState framed icon={Package} title="No medicines yet" description="Add medicines in Inventory; suggestions follow from their sales." />
        ) : (
          <EmptyState
            framed
            icon={CircleCheck}
            title="Nothing needs action"
            description="Nothing to reorder and no stockout or expiry risk. Tick “All medicines” to see everything."
          />
        )
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Medicine</TableHead>
              <TableHead className="text-right whitespace-normal">Stock now</TableHead>
              <TableHead className="text-right whitespace-normal">Usable at arrival</TableHead>
              <TableHead className="text-right whitespace-normal">On order</TableHead>
              <TableHead className="text-right whitespace-normal">Forecast 7d</TableHead>
              <TableHead className="text-right">Suggested</TableHead>
              <TableHead>Flags</TableHead>
              <TableHead className="text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          {/* One <tbody> per medicine, so its "why" row opens right under it. */}
          {rows.map((s) => (
            <Collapsible key={s.medicineId} render={<tbody />}>
              <TableRow className={s.dismissed ? "text-muted-foreground" : undefined}>
                <TableCell className="min-w-48 whitespace-normal">
                  <Link href={`/inventory/${s.medicineId}`} className="font-medium underline-offset-4 hover:underline">
                    {s.medicineName}
                  </Link>
                  {s.atcCode && <div className="font-mono text-xs text-muted-foreground">{s.atcCode}</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(s.stockNow)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(s.usableStock)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQty(s.onOrder)}
                  {s.incomingTransfers > 0 && <div className="text-xs text-muted-foreground">+{formatQty(s.incomingTransfers)} transfer</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{s.forecast ? formatQty(s.forecast.units7) : "—"}</TableCell>
                <TableCell className={`text-right font-semibold tabular-nums ${s.suggestedQuantity ? "" : "text-muted-foreground"}`}>
                  {s.suggestedQuantity}
                </TableCell>
                <TableCell className="min-w-44 whitespace-normal">
                  <div className="flex flex-wrap gap-1">
                    <StatusBadges statuses={flags(s)} />
                    {s.transfer && (
                      <Badge variant="secondary" className="h-auto whitespace-normal text-left">
                        <ArrowLeftRight />
                        Transfer {s.transfer.quantity} from {s.transfer.fromPharmacyName}
                      </Badge>
                    )}
                    {s.dismissed && <Badge variant="outline">Dismissed</Badge>}
                  </div>
                </TableCell>
                <TableCell className="min-w-56">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <CollapsibleTrigger className={buttonVariants({ variant: "ghost", size: "sm" })}>Why?</CollapsibleTrigger>
                    {s.transfer && canTransfer && (
                      <RequestTransferDialog medicineId={s.medicineId} medicineName={s.medicineName} transfer={s.transfer} />
                    )}
                    <AcceptDialog suggestion={s} suppliers={suppliers} />
                    {s.dismissed ? (
                      <ActionButton action={restoreSuggestion.bind(null, s.medicineId)} label="Restore" pendingLabel="Restoring…" />
                    ) : (
                      <DismissDialog suggestion={s} />
                    )}
                  </div>
                </TableCell>
              </TableRow>
              <CollapsibleContent render={<tr className="border-b bg-muted/30" />}>
                <TableCell colSpan={COLUMNS} className="whitespace-normal">
                  <Why s={s} arrival={addDays(now, s.leadTimeDays)} />
                </TableCell>
              </CollapsibleContent>
            </Collapsible>
          ))}
        </Table>
      )}
    </div>
  )
}

/** Every input of the suggestion, and the formula with the numbers filled in. `arrival` = today + lead time. */
function Why({ s, arrival }: { s: Suggestion; arrival: string }) {
  const n = formatQty
  const f = s.forecast
  const chosen = s.suppliers.find((o) => o.supplierId === s.supplierId)
  const leadSource =
    s.leadTimeSource === "measured"
      ? `median of ${chosen?.supplierName}’s ${chosen?.ordersReceived} received orders`
      : s.leadTimeSource === "promised"
        ? `promised by ${chosen?.supplierName}`
        : "set on the medicine"
  const capped = s.shelfLifeCap !== null && s.neededQuantity > s.shelfLifeCap
  const rounded = s.packSize > 1 || s.minOrderQuantity > 1
  return (
    <div className="flex flex-col gap-3 py-2">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
        <Line label="Lead time">
          {s.leadTimeDays} days, {leadSource} (an order placed today arrives {arrival})
        </Line>
        <Line label="Forecast">
          {f ? (
            <>
              {f.method === "model" ? "Model" : "7-day average"}, generated {longDate(f.generatedAt)} from sales through{" "}
              {longDate(f.historyEnd)}: {n(f.units7)} units in 7 days · {n(f.units14)} in 14 · {n(f.units30)} in 30
            </>
          ) : (
            <span className="text-warning-foreground">No forecast. Use “Refresh forecasts”.</span>
          )}
        </Line>
        <Line label="Lead demand">
          {n(s.leadDemand)} units expected to sell in the next {s.leadTimeDays} days
        </Line>
        <Line label="Safety stock">
          {n(s.safetyStock)} {SAFETY_SOURCE[s.safetyStockSource]}
        </Line>
        <Line label="Target">
          lead demand + safety stock = {n(s.leadDemand)} + {n(s.safetyStock)} = {n(s.targetStock)}
        </Line>
        <Line label="Usable stock">
          {n(s.usableStock)} in batches expiring after {arrival} ({n(s.stockNow)} usable today)
        </Line>
        <Line label="On order">{n(s.onOrder)} on draft and sent purchase orders</Line>
        {(s.incomingTransfers > 0 || s.transfer) && (
          <Line label="Incoming transfers">{n(s.incomingTransfers)} requested or shipped from other pharmacies of the organization</Line>
        )}
        {s.transfer && (
          <Line label="Transfer first">
            <span className="font-medium">
              {s.transfer.quantity} from {s.transfer.fromPharmacyName}
            </span>
            :{" "}
            {s.transfer.reason === "surplus"
              ? `it holds ${n(s.transfer.theirStock)}, ${s.transfer.surplus} above its own target of ${n(s.transfer.theirTarget)}`
              : `≈ ${n(s.transfer.unitsAtRisk)} of its units will likely expire before they sell there`}
            . Without the transfer the order would be {s.transfer.orderWithoutTransfer}.
          </Line>
        )}
        <Line label="Needed">
          <span className="font-mono">
            max(0, ⌈{n(s.targetStock)} − {n(s.usableStock)} − {n(s.onOrder)}
            {(s.incomingTransfers > 0 || s.transfer) && ` − ${n(s.incomingTransfers)}`}
            {s.transfer && ` − ${s.transfer.quantity}`}⌉) = {s.neededQuantity}
          </span>
        </Line>
        <Line label="Shelf-life cap">
          {s.shelfLifeCap === null
            ? "none (no forecast)"
            : `at most ${s.shelfLifeCap}: what the forecast sells in ${s.shelfLifeDays} days, the medicine’s typical shelf life${capped ? `, so ${s.neededQuantity} → ${s.shelfLifeCap}` : ""}`}
        </Line>
        <Line label="Suggested">
          {rounded ? (
            <>
              {capped ? s.shelfLifeCap : s.neededQuantity} rounded up to whole packs of {s.packSize} and at least {s.minOrderQuantity} (
              {chosen?.supplierName}) = <span className="font-semibold">{s.suggestedQuantity}</span>
            </>
          ) : (
            <span className="font-semibold">{s.suggestedQuantity}</span>
          )}
        </Line>
        {s.stockout && (
          <Line label="Stockout">
            <span className="text-destructive">
              Usable stock runs out on {s.stockout.date}, in {s.stockout.days} day{s.stockout.days === 1 ? "" : "s"}
            </span>
          </Line>
        )}
      </dl>
      {s.suppliers.length > 0 && (
        <div>
          <p className="font-medium">Suppliers</p>
          <p className="text-muted-foreground">
            Pre-selected: the cheapest that arrives before the stockout (the fastest when none does). Each quantity is recalculated with
            that supplier’s lead time, pack size and minimum order.
          </p>
          <Table className="mt-1">
            <TableHeader>
              <TableRow>
                <TableHead>Supplier</TableHead>
                <TableHead className="text-right">Unit price</TableHead>
                <TableHead className="text-right">Lead time</TableHead>
                <TableHead className="text-right">On time</TableHead>
                <TableHead>In time?</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead className="text-right">Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {s.suppliers.map((o) => (
                <TableRow key={o.supplierId} className={o.supplierId === s.supplierId ? "font-medium" : undefined}>
                  <TableCell>
                    {o.supplierName}
                    {o.supplierId === s.supplierId && <Badge variant="outline" className="ml-2">Pre-selected</Badge>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{o.unitPrice.toFixed(3)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {o.leadTimeDays} d <span className="text-xs font-normal text-muted-foreground">{o.leadTimeSource}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {o.onTimeRate == null ? "—" : `${Math.round(o.onTimeRate * 100)}% of ${o.ordersReceived}`}
                  </TableCell>
                  <TableCell>{s.stockout ? (o.arrivesBeforeStockout ? "Yes" : "No") : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{o.suggestedQuantity}</TableCell>
                  <TableCell className="text-right tabular-nums">{(o.suggestedQuantity * o.unitPrice).toFixed(3)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {s.expiryRisk.length > 0 && (
        <div>
          <p className="font-medium text-warning-foreground">Likely to expire before they sell</p>
          <ul className="mt-1 flex flex-col gap-1">
            {s.expiryRisk.map((b) => (
              <li key={b.batchId}>
                Batch <span className="font-mono text-xs">{b.batchNumber}</span>, expires {b.expiryDate}: ≈ {n(b.unitsAtRisk)} of{" "}
                {n(b.quantity)} units at risk
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </>
  )
}
