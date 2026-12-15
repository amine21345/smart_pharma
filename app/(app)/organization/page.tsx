import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import {
  AddOrgMemberDialog,
  AttachPharmacyDialog,
  CreateOrganizationDialog,
  DetachPharmacyDialog,
  GroupOrderDialog,
  RemoveOrgMemberDialog,
} from "@/components/organization/org-dialogs"
import { PageHeader } from "@/components/page-header"
import { OrderStatusBadge } from "@/components/purchase-orders/order-status-badge"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy, getMe } from "@/lib/auth"
import { type OrgDashboard, type Organization, getOrgDashboard, getOrganization, listOrganizations } from "@/lib/organizations"
import { formatMoney, formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Organization · SmartPharma" }

// A view only (phase 15): every create / update / delete on it happens in a dialog.
export default function OrganizationPage({ searchParams }: PageProps<"/organization">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <OrganizationView searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function OrganizationView({ searchParams }: { searchParams: PageProps<"/organization">["searchParams"] }) {
  const [sp, orgs, pharmacy, me] = await Promise.all([searchParams, listOrganizations(), getCurrentPharmacy(), getMe()])
  const picked = orgs.find((o) => o.id === sp.org) ?? orgs.find((o) => o.id === pharmacy.organizationId) ?? orgs[0]

  if (!picked) {
    return (
      <>
        <PageHeader
          title="Organization"
          description="Group the pharmacies you own: see their stock side by side, transfer stock between them and order together."
          actions={<CreateOrganizationDialog />}
        />
        <p className="py-12 text-center text-muted-foreground">
          You are not in an organization. Create one, or ask an org admin to add you.
        </p>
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
      <Locations dash={dash} />
      <NetworkForecast dash={dash} pharmacies={org.pharmacies} />
      <GroupOrders dash={dash} org={org} admin={admin} defaultLead={pharmacy.organizationId === org.id ? pharmacy.id : undefined} />
      <RecentTransfers dash={dash} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Pharmacies org={org} admin={admin} attachable={attachable} />
        <Members org={org} admin={admin} meId={me.user.id} />
      </div>
    </>
  )
}

/** Stock, alerts and sales per location, side by side (the pharmacy dashboard's numbers). */
function Locations({ dash }: { dash: OrgDashboard }) {
  const L = dash.locations
  const rows: [string, (l: (typeof L)[number]) => React.ReactNode][] = [
    ["Medicines", (l) => l.stats.medicines],
    ["Units in stock", (l) => formatQty(l.stats.unitsInStock)],
    ["Stock value", (l) => formatMoney(l.stats.inventoryValue.value, l.currency)],
    ["Out of stock", (l) => <Tone n={l.stats.outOfStock} tone="red" />],
    ["Low stock", (l) => <Tone n={l.stats.lowStock} tone="amber" />],
    ["Expiring soon", (l) => <Tone n={l.stats.expiringSoon} tone="amber" />],
    ["Expired on shelf", (l) => <Tone n={l.stats.expired} tone="red" />],
    [
      "Alerts",
      (l) => (
        <span>
          <Tone n={l.alerts.critical} tone="red" /> critical · <Tone n={l.alerts.warning} tone="amber" /> warning
        </span>
      ),
    ],
    ["Sales today", (l) => `${l.stats.salesToday.sales} · ${formatMoney(l.stats.salesToday.revenue, l.currency)}`],
    ["Sales, last 7 days", (l) => `${l.stats.salesLast7Days.sales} · ${formatMoney(l.stats.salesLast7Days.revenue, l.currency)}`],
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Locations</CardTitle>
        <CardDescription>Stock, alerts and sales of each pharmacy, side by side: the same numbers as each pharmacy’s dashboard.</CardDescription>
      </CardHeader>
      <CardContent>
        {L.length === 0 ? (
          <p className="text-sm text-muted-foreground">No pharmacies yet. An org admin adds the pharmacies they own.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                {L.map((l) => (
                  <TableHead key={l.id} className="text-right whitespace-normal">
                    {l.name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([label, cell]) => (
                <TableRow key={label}>
                  <TableCell className="text-muted-foreground">{label}</TableCell>
                  {L.map((l) => (
                    <TableCell key={l.id} className="text-right tabular-nums">
                      {cell(l)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

function Tone({ n, tone }: { n: number; tone: "red" | "amber" }) {
  if (!n) return <span className="text-muted-foreground">0</span>
  return <span className={tone === "red" ? "font-medium text-destructive" : "font-medium text-amber-700 dark:text-amber-400"}>{n}</span>
}

/** Org total per medicine = the sum of each location's latest forecast. */
function NetworkForecast({ dash, pharmacies }: { dash: OrgDashboard; pharmacies: Organization["pharmacies"] }) {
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
          <p className="text-sm text-muted-foreground">No forecasts yet. Use “Refresh forecasts” on each location’s Replenishment page.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Medicine</TableHead>
                {pharmacies.map((p) => (
                  <TableHead key={p.id} className="text-right whitespace-normal">
                    {p.name}
                  </TableHead>
                ))}
                <TableHead className="text-right">Org total 30 d</TableHead>
                <TableHead className="text-right">Org total 7 d</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dash.forecast.map((f) => (
                <TableRow key={f.medicineName}>
                  <TableCell className="font-medium">{f.medicineName}</TableCell>
                  {pharmacies.map((p) => (
                    <TableCell key={p.id} className="text-right tabular-nums">
                      {f.locations[p.id] ? formatQty(f.locations[p.id].units30) : "—"}
                    </TableCell>
                  ))}
                  <TableCell className="text-right font-semibold tabular-nums">{formatQty(f.units30)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatQty(f.units7)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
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
          <p className="text-sm text-muted-foreground">No group orders yet.</p>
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
          <p className="text-sm text-muted-foreground">No transfers yet. Replenishment suggests them when a location can spare stock.</p>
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
                    <Badge variant="outline" className="capitalize">
                      {t.status}
                    </Badge>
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

function Pharmacies({ org, admin, attachable }: { org: Organization; admin: boolean; attachable: { id: string; name: string }[] }) {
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
        <Table>
          <TableBody>
            {org.pharmacies.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <div className="font-medium">{p.name}</div>
                  {p.address && <div className="text-xs text-muted-foreground">{p.address}</div>}
                </TableCell>
                <TableCell className="text-right">{admin && <DetachPharmacyDialog orgId={org.id} pharmacy={p} />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
        <Table>
          <TableBody>
            {org.members.map((m) => (
              <TableRow key={m.userId}>
                <TableCell>
                  <div className="font-medium">
                    {m.fullName}
                    {m.userId === meId && <span className="font-normal text-muted-foreground"> (you)</span>}
                  </div>
                  <div className="text-xs text-muted-foreground">{m.email}</div>
                </TableCell>
                <TableCell>
                  <Badge variant={m.role === "org_admin" ? "secondary" : "outline"}>{m.role === "org_admin" ? "Org admin" : "Org viewer"}</Badge>
                </TableCell>
                <TableCell className="text-right">{admin && <RemoveOrgMemberDialog orgId={org.id} member={m} />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
