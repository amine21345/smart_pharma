import { ArrowLeftRight, Building2, ChartSpline, CircleAlert, Layers, MapPin, Store, Users, Wallet } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { StatCard, StatCardSkeleton } from "@/components/dashboard/stat-card"
import { EmptyState } from "@/components/empty-state"
import {
  AddOrgMemberDialog,
  AttachPharmacyDialog,
  CreateOrganizationDialog,
  DetachPharmacyDialog,
  GroupOrderDialog,
  RemoveOrgMemberDialog,
} from "@/components/organization/org-dialogs"
import { PageHeader } from "@/components/page-header"
import { OrderStatusBadge, TransferStatusBadge } from "@/components/purchase-orders/order-status-badge"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { findCurrentPharmacy, getMe } from "@/lib/auth"
import { type OrgDashboard, type Organization, getOrgDashboard, getOrganization, listOrganizations } from "@/lib/organizations"
import { formatMoney, formatQty } from "@/lib/stock"
import { cn } from "@/lib/utils"

export const metadata: Metadata = { title: "Organization · SmartPharma" }

// One colour per location, the same in its card and in the forecast split (amber left out: it means "flagged").
const COLORS = ["var(--chart-1)", "var(--chart-3)", "var(--chart-2)", "var(--chart-5)"]
const colorOf = (pharmacies: { id: string }[], id: string) => COLORS[Math.max(0, pharmacies.findIndex((p) => p.id === id)) % COLORS.length]
// Forecasts are fractional; whole units read better side by side.
const units = (n: number) => formatQty(Math.round(n))

// A view only (phase 15): every create / update / delete on it happens in a dialog.
export default function OrganizationPage({ searchParams }: PageProps<"/organization">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <Suspense
        fallback={
          <div className="flex flex-col gap-6">
            <Skeleton className="h-14 w-full max-w-lg rounded-xl" />
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <StatCardSkeleton key={i} />
              ))}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Skeleton className="h-80 rounded-xl" />
              <Skeleton className="h-80 rounded-xl" />
            </div>
          </div>
        }
      >
        <OrganizationView searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function OrganizationView({ searchParams }: { searchParams: PageProps<"/organization">["searchParams"] }) {
  // findCurrentPharmacy: this page also serves users with an organization role and no pharmacy of their own
  const [sp, orgs, pharmacy, me] = await Promise.all([searchParams, listOrganizations(), findCurrentPharmacy(), getMe()])
  const picked = orgs.find((o) => o.id === sp.org) ?? orgs.find((o) => o.id === pharmacy?.organizationId) ?? orgs[0]
  const noPharmacy = !pharmacy && (
    <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning-foreground">
      You aren’t a member of any pharmacy, so stock, sales and orders aren’t available to you. Ask a pharmacy owner to add you to their
      team.
    </p>
  )

  if (!picked) {
    return (
      <>
        <PageHeader
          title="Organization"
          description="Group the pharmacies you own: see their stock side by side, transfer stock between them and order together."
          actions={<CreateOrganizationDialog />}
        />
        {noPharmacy}
        <EmptyState
          framed
          icon={Building2}
          title="You are not in an organization"
          description="Use “Create organization” to group the pharmacies you own, or ask an org admin to add you."
        />
      </>
    )
  }

  const [org, dash] = await Promise.all([getOrganization(picked.id), getOrgDashboard(picked.id)])
  const admin = org.role === "org_admin"
  const attachable = me.pharmacies.filter((p) => p.role === "owner" && !p.organizationId)

  return (
    <>
      <PageHeader
        title={org.name}
        description={
          <>
            {org.pharmacies.length} location{org.pharmacies.length === 1 ? "" : "s"} · you are{" "}
            {admin ? "org admin" : "org viewer (read only)"}
          </>
        }
        actions={
          <>
            {orgs.length > 1 &&
              orgs
                .filter((o) => o.id !== org.id)
                .map((o) => (
                  <Link key={o.id} href={`/organization?org=${o.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    {o.name}
                  </Link>
                ))}
            <CreateOrganizationDialog />
          </>
        }
      />
      {noPharmacy}
      <NetworkTotals dash={dash} />
      <Locations dash={dash} pharmacies={org.pharmacies} currentId={pharmacy?.id} />
      <NetworkForecast dash={dash} pharmacies={org.pharmacies} />
      <GroupOrders dash={dash} org={org} admin={admin} defaultLead={pharmacy?.organizationId === org.id ? pharmacy.id : undefined} />
      <RecentTransfers dash={dash} />
      <div className="grid gap-6 *:min-w-0 lg:grid-cols-2">
        <Pharmacies org={org} admin={admin} attachable={attachable} currentId={pharmacy?.id} />
        <Members org={org} admin={admin} meId={me.user.id} />
      </div>
    </>
  )
}

/** The whole network at a glance; money only when every location counts in the same currency. */
function NetworkTotals({ dash }: { dash: OrgDashboard }) {
  const L = dash.locations
  if (L.length === 0) return null
  const sum = (f: (l: (typeof L)[number]) => number) => L.reduce((n, l) => n + f(l), 0)
  const currency = L.every((l) => l.currency === L[0].currency) ? L[0].currency : null
  const critical = sum((l) => l.alerts.critical)
  const warning = sum((l) => l.alerts.warning)
  const sales = sum((l) => l.stats.salesLast7Days.sales)
  return (
    <section aria-label="Network totals" className="grid gap-4 *:min-w-0 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard icon={Store} label="Locations" value={L.length} note={`${formatQty(sum((l) => l.stats.medicines))} medicines listed in all`} />
      <StatCard
        icon={Wallet}
        label="Stock value"
        value={currency ? formatMoney(sum((l) => l.stats.inventoryValue.value), currency) : "Mixed"}
        note={currency ? `${formatQty(sum((l) => l.stats.unitsInStock))} units at unit cost` : "locations use different currencies"}
      />
      <StatCard
        icon={CircleAlert}
        label="Alerts"
        value={formatQty(critical + warning)}
        note={`${critical} critical · ${warning} warning`}
        tone={critical ? "destructive" : warning ? "warning" : "default"}
      />
      <StatCard
        icon={ChartSpline}
        label="Sales, last 7 days"
        value={currency ? formatMoney(sum((l) => l.stats.salesLast7Days.revenue), currency) : formatQty(sales)}
        note={`${formatQty(sales)} sale${sales === 1 ? "" : "s"} across the network`}
      />
    </section>
  )
}

const ALERT_LABELS: Record<string, string> = {
  out_of_stock: "Out of stock",
  low_stock: "Low stock",
  expired: "Expired",
  expiring: "Expiring",
  recalled: "Recalled",
  late_order: "Order late",
}
const alertLabel = (type: string) => ALERT_LABELS[type] ?? type.replaceAll("_", " ")

/** One card per location, side by side: the same numbers as each pharmacy’s dashboard. */
function Locations({ dash, pharmacies, currentId }: { dash: OrgDashboard; pharmacies: Organization["pharmacies"]; currentId?: string }) {
  const L = dash.locations
  if (L.length === 0) {
    return (
      <EmptyState framed icon={Store} title="No pharmacies yet" description="An org admin adds the pharmacies they own with “Add pharmacy” below." />
    )
  }
  return (
    <section aria-labelledby="locations" className="flex flex-col gap-3">
      <div>
        <h2 id="locations" className="text-base font-semibold">
          Locations
        </h2>
        <p className="text-sm text-muted-foreground">Stock, alerts and sales of each pharmacy, side by side: the same numbers as its dashboard.</p>
      </div>
      <div className={cn("grid gap-4 *:min-w-0", L.length > 1 && "md:grid-cols-2", L.length > 2 && "2xl:grid-cols-3")}>
        {L.map((l) => {
          const s = l.stats
          const money = (n: number) => formatMoney(n, l.currency)
          const statuses: [string, number, "destructive" | "warning"][] = [
            ["Out of stock", s.outOfStock, "destructive"],
            ["Expired on shelf", s.expired, "destructive"],
            ["Low stock", s.lowStock, "warning"],
            ["Expiring soon", s.expiringSoon, "warning"],
          ]
          return (
            <Card key={l.id} className="@container gap-0 py-0">
              <div className="flex items-start gap-3 border-b px-5 py-4">
                <span aria-hidden className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: colorOf(pharmacies, l.id) }} />
                <div className="min-w-0 flex-1">
                  <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                    {l.name}
                    {l.id === currentId && <Badge variant="neutral">Current</Badge>}
                  </h3>
                  {l.address && (
                    <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
                      <MapPin className="size-3 shrink-0" />
                      {l.address}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  {l.alerts.critical > 0 && <Badge variant="destructive">{l.alerts.critical} critical</Badge>}
                  {l.alerts.warning > 0 && <Badge variant="warning">{l.alerts.warning} warning</Badge>}
                  {!l.alerts.critical && !l.alerts.warning && <Badge variant="success">All clear</Badge>}
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b px-5 py-4 @sm:grid-cols-3">
                <div className="col-span-2 @sm:col-span-1">
                  <dt className="text-xs text-muted-foreground">Stock value</dt>
                  <dd className="mt-1 text-lg leading-tight font-semibold tracking-tight tabular-nums">{money(s.inventoryValue.value)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Units in stock</dt>
                  <dd className="mt-1 text-lg leading-tight font-semibold tracking-tight tabular-nums">{formatQty(s.unitsInStock)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Medicines</dt>
                  <dd className="mt-1 text-lg leading-tight font-semibold tracking-tight tabular-nums">{formatQty(s.medicines)}</dd>
                </div>
              </dl>

              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 px-5 py-4 text-sm">
                {statuses.map(([label, n, tone]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd
                      className={cn(
                        "min-w-6 rounded-md px-1.5 text-center font-medium tabular-nums",
                        !n && "text-muted-foreground",
                        n > 0 && tone === "destructive" && "bg-destructive/10 text-destructive-foreground",
                        n > 0 && tone === "warning" && "bg-warning/18 text-warning-foreground",
                      )}
                    >
                      {n}
                    </dd>
                  </div>
                ))}
              </dl>

              {l.alerts.top.length > 0 && (
                <ul className="flex flex-col gap-1.5 border-t px-5 py-3 text-sm">
                  {l.alerts.top.slice(0, 3).map((a, i) => (
                    <li key={`${a.type}-${a.medicineName}-${i}`} className="flex items-center gap-2">
                      <Badge variant={a.severity === "critical" ? "destructive" : "warning"}>{alertLabel(a.type)}</Badge>
                      <span className="truncate">{a.medicineName}</span>
                    </li>
                  ))}
                </ul>
              )}

              <dl className="mt-auto grid grid-cols-2 divide-x border-t bg-muted/40 text-sm">
                <div className="px-5 py-3">
                  <dt className="text-xs text-muted-foreground">Sales today</dt>
                  <dd className="mt-0.5 tabular-nums">
                    <span className="font-medium">{money(s.salesToday.revenue)}</span>
                    <span className="text-muted-foreground"> · {s.salesToday.sales}</span>
                  </dd>
                </div>
                <div className="px-5 py-3">
                  <dt className="text-xs text-muted-foreground">Last 7 days</dt>
                  <dd className="mt-0.5 tabular-nums">
                    <span className="font-medium">{money(s.salesLast7Days.revenue)}</span>
                    <span className="text-muted-foreground"> · {s.salesLast7Days.sales}</span>
                  </dd>
                </div>
              </dl>
            </Card>
          )
        })}
      </div>
    </section>
  )
}

/** Org total per medicine = the sum of each location's latest forecast. */
function NetworkForecast({ dash, pharmacies }: { dash: OrgDashboard; pharmacies: Organization["pharmacies"] }) {
  const total30 = dash.forecast.reduce((n, f) => n + f.units30, 0)
  const total7 = dash.forecast.reduce((n, f) => n + f.units7, 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Network forecast</CardTitle>
        <CardDescription>
          Each location’s latest 30-day forecast and their sum. Medicines are matched across locations by barcode, else by name. Whether
          one pooled model across locations predicts better is only measured once there is real multi-location sales history: the demo
          branch is example data scaled from the same Kaggle pharmacy.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {dash.forecast.length === 0 ? (
          <EmptyState icon={ChartSpline} title="No forecasts yet" description="Use “Refresh forecasts” on each location’s Replenishment page." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Medicine</TableHead>
                {pharmacies.map((p) => (
                  <TableHead key={p.id} className="text-right">
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: colorOf(pharmacies, p.id) }} />
                      {p.name}
                    </span>
                  </TableHead>
                ))}
                <TableHead className="min-w-36">Split, 30 days</TableHead>
                <TableHead className="text-right">Org 30 d</TableHead>
                <TableHead className="text-right">Org 7 d</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dash.forecast.map((f) => (
                <TableRow key={f.medicineName}>
                  <TableCell className="min-w-44 font-medium whitespace-normal">{f.medicineName}</TableCell>
                  {pharmacies.map((p) => (
                    <TableCell key={p.id} className="text-right tabular-nums">
                      {f.locations[p.id] ? units(f.locations[p.id].units30) : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                  ))}
                  <TableCell>
                    <div className="flex h-2 w-full min-w-28 overflow-hidden rounded-full bg-muted" role="img" aria-label={`Split of ${units(f.units30)} units across locations`}>
                      {pharmacies.map((p) =>
                        f.locations[p.id] && f.units30 > 0 ? (
                          <span
                            key={p.id}
                            className="h-full"
                            style={{ width: `${(f.locations[p.id].units30 / f.units30) * 100}%`, background: colorOf(pharmacies, p.id) }}
                          />
                        ) : null,
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{units(f.units30)}</TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums">{units(f.units7)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>All medicines</TableCell>
                {pharmacies.map((p) => (
                  <TableCell key={p.id} className="text-right tabular-nums">
                    {units(dash.forecast.reduce((n, f) => n + (f.locations[p.id]?.units30 ?? 0), 0))}
                  </TableCell>
                ))}
                <TableCell />
                <TableCell className="text-right font-semibold tabular-nums">{units(total30)}</TableCell>
                <TableCell className="text-right tabular-nums">{units(total7)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

function GroupOrders({ dash, org, admin, defaultLead }: { dash: OrgDashboard; org: Organization; admin: boolean; defaultLead?: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Group orders</CardTitle>
        <CardDescription>
          Accepted suggestions of several locations combined into one order for the supplier, delivered per pharmacy. It lives on the lead
          pharmacy’s Purchase orders page, where it is sent and received.
          {dash.drafts.length > 0 && ` ${dash.drafts.length} draft order${dash.drafts.length === 1 ? "" : "s"} can be combined.`}
        </CardDescription>
        {admin && (
          <CardAction>
            <GroupOrderDialog orgId={org.id} drafts={dash.drafts} pharmacies={org.pharmacies} defaultLead={defaultLead} />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {dash.groupOrders.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="No group orders yet"
            description={admin ? "Once two locations have draft orders, use “Group order” to combine them." : "An org admin combines the locations’ draft orders into one."}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Lead pharmacy</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Delivery split</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dash.groupOrders.map((g) => (
                <TableRow key={g.id}>
                  <TableCell className="font-mono">#{g.id.slice(0, 8)}</TableCell>
                  <TableCell>{g.leadPharmacyName}</TableCell>
                  <TableCell>{g.supplierName ?? <span className="text-muted-foreground">No supplier</span>}</TableCell>
                  <TableCell className="whitespace-normal">
                    {g.split.map((s) => `${s.pharmacyName}: ${formatQty(s.units)} units`).join(" · ")}
                  </TableCell>
                  <TableCell>
                    <OrderStatusBadge status={g.status} />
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

function RecentTransfers({ dash }: { dash: OrgDashboard }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Transfers</CardTitle>
        <CardDescription>
          The latest 50 between locations. Each pharmacy requests, ships and receives them on its own Purchase orders page; every step is
          in both pharmacies’ audit trail.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {dash.transfers.length === 0 ? (
          <EmptyState icon={ArrowLeftRight} title="No transfers yet" description="Replenishment suggests them when a location can spare stock." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Medicine</TableHead>
                <TableHead>From</TableHead>
                <TableHead>To</TableHead>
                <TableHead className="text-right">Units</TableHead>
                <TableHead>Batch</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dash.transfers.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-medium">{t.medicineName}</TableCell>
                  <TableCell>{t.fromPharmacyName}</TableCell>
                  <TableCell>{t.toPharmacyName}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatQty(t.quantity)}</TableCell>
                  <TableCell className="font-mono text-xs">{t.batchNumber ?? "—"}</TableCell>
                  <TableCell>
                    <TransferStatusBadge status={t.status} />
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

function Pharmacies({
  org,
  admin,
  attachable,
  currentId,
}: {
  org: Organization
  admin: boolean
  attachable: { id: string; name: string }[]
  currentId?: string
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pharmacies</CardTitle>
        <CardDescription>Each keeps its own team and roles. An org admin adds pharmacies they own.</CardDescription>
        {admin && (
          <CardAction>
            <AttachPharmacyDialog orgId={org.id} pharmacies={attachable} />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {org.pharmacies.length === 0 ? (
          <EmptyState icon={Store} title="No pharmacies yet" description={admin ? "Use “Add pharmacy” to add one you own." : "An org admin adds the pharmacies they own."} />
        ) : (
          <ul className="-my-2 divide-y">
            {org.pharmacies.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2.5">
                <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: colorOf(org.pharmacies, p.id) }} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    {p.name}
                    {p.id === currentId && <Badge variant="neutral">Current</Badge>}
                  </div>
                  {p.address && <div className="truncate text-xs text-muted-foreground">{p.address}</div>}
                </div>
                {admin && <DetachPharmacyDialog orgId={org.id} pharmacy={p} />}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

function Members({ org, admin, meId }: { org: Organization; admin: boolean; meId: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Members</CardTitle>
        <CardDescription>Org viewers see every location; org admins also manage the organization. Pharmacy roles are separate.</CardDescription>
        {admin && (
          <CardAction>
            <AddOrgMemberDialog orgId={org.id} />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {org.members.length === 0 ? (
          <EmptyState icon={Users} title="No members yet" description="Use “Add member” to give someone a view of every location." />
        ) : (
          <ul className="-my-2 divide-y">
            {org.members.map((m) => (
              <li key={m.userId} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {m.fullName}
                    {m.userId === meId && <span className="font-normal text-muted-foreground"> (you)</span>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{m.email}</div>
                </div>
                <Badge variant={m.role === "org_admin" ? "secondary" : "neutral"}>{m.role === "org_admin" ? "Org admin" : "Org viewer"}</Badge>
                {admin && <RemoveOrgMemberDialog orgId={org.id} member={m} />}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
