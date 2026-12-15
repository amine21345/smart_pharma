import { ClipboardCheck } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { EmptyState } from "@/components/empty-state"
import { NewCountDialog } from "@/components/inventory/count-dialogs"
import { CountStatusBadge } from "@/components/inventory/status-badges"
import { BackLink, PageHeader } from "@/components/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { listAllMedicines } from "@/lib/inventory"
import { listCounts } from "@/lib/stock-counts"
import { formatMoney } from "@/lib/stock"

export const metadata: Metadata = { title: "Stock counts · SmartPharma" }

export default function CountsPage() {
  return (
    <div className="flex flex-col gap-6 py-6">
      <BackLink href="/inventory">Inventory</BackLink>
      <Suspense
        fallback={
          <div className="flex flex-col gap-6">
            <Skeleton className="h-14 w-full max-w-lg rounded-xl" />
            <Skeleton className="h-80 w-full rounded-xl" />
          </div>
        }
      >
        <Counts />
      </Suspense>
    </div>
  )
}

async function Counts() {
  const [counts, pharmacy] = await Promise.all([listCounts(), getCurrentPharmacy()])
  const canManage = pharmacy.role !== "staff"
  const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: pharmacy.timezone })
  const open = counts.find((c) => c.status === "open")
  const medicines = canManage ? (await listAllMedicines()).map((m) => ({ id: m.id, name: m.name })) : []
  const money = (n: number) => formatMoney(n, pharmacy.currency)

  return (
    <>
      <PageHeader
        title="Stock counts"
        description="Count the shelves, review the differences, approve to correct the stock."
        actions={canManage && <NewCountDialog medicines={medicines} disabled={!!open} />}
      />

      {open && (
        <Card className="ring-warning/40">
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {open.scope}
              <CountStatusBadge status="open" />
            </CardTitle>
            <CardDescription>
              {open.counted} of {open.lines} batches counted · started {dateTime.format(new Date(open.createdAt))}
              {open.createdBy && ` by ${open.createdBy}`}
              {canManage && ". Finish or cancel it before starting another."}
            </CardDescription>
            <CardAction>
              <Link href={`/inventory/counts/${open.id}`} className={buttonVariants()}>
                Continue counting
              </Link>
            </CardAction>
          </CardHeader>
          <div className="px-(--card-spacing)">
            <Progress value={open.lines ? (open.counted / open.lines) * 100 : 0} aria-label="Batches counted" />
          </div>
        </Card>
      )}

      {counts.length === 0 ? (
        <EmptyState
          framed
          icon={ClipboardCheck}
          title="No counts yet"
          description={canManage ? "Use “New count” to count a shelf, a location or the whole pharmacy." : "A pharmacist or owner starts a count; you can then enter what you see."}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Scope</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>By</TableHead>
              <TableHead className="text-right">Batches</TableHead>
              <TableHead className="text-right">Gain</TableHead>
              <TableHead className="text-right">Loss</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {counts.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <Link href={`/inventory/counts/${c.id}`} className="font-medium underline-offset-4 hover:underline">
                    {dateTime.format(new Date(c.createdAt))}
                  </Link>
                </TableCell>
                <TableCell>{c.scope}</TableCell>
                <TableCell>
                  <CountStatusBadge status={c.status} />
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {c.createdBy ?? "—"}
                  {c.closedBy && c.closedBy !== c.createdBy && ` · ${c.status} by ${c.closedBy}`}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.counted}/{c.lines}
                </TableCell>
                <TableCell className={`text-right tabular-nums ${c.status === "approved" && c.gainValue > 0 ? "text-success-foreground" : ""}`}>
                  {c.status === "approved" ? money(c.gainValue) : "—"}
                </TableCell>
                <TableCell className="text-right tabular-nums text-destructive">
                  {c.status === "approved" && c.lossValue ? money(-c.lossValue) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  )
}
