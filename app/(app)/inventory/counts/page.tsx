import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { NewCountDialog } from "@/components/inventory/count-dialogs"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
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
      <Link href="/inventory" className="text-sm text-muted-foreground hover:underline">
        ← Inventory
      </Link>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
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
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Stock counts</h1>
          <p className="text-muted-foreground">Count the shelves, review the differences, approve to correct the stock.</p>
        </div>
        {canManage && <NewCountDialog medicines={medicines} disabled={!!open} />}
      </div>

      {open && (
        <Card>
          <CardHeader>
            <CardTitle>{open.scope} in progress</CardTitle>
            <CardDescription>
              {open.counted} of {open.lines} batches counted · started {dateTime.format(new Date(open.createdAt))}
              {open.createdBy && ` by ${open.createdBy}`}
            </CardDescription>
            <CardAction>
              <Link href={`/inventory/counts/${open.id}`} className={buttonVariants()}>
                Continue counting
              </Link>
            </CardAction>
          </CardHeader>
        </Card>
      )}

      {counts.length === 0 ? (
        <p className="text-sm text-muted-foreground">No counts yet.</p>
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
                  <Link href={`/inventory/counts/${c.id}`} className="underline-offset-4 hover:underline">
                    {dateTime.format(new Date(c.createdAt))}
                  </Link>
                </TableCell>
                <TableCell>{c.scope}</TableCell>
                <TableCell>
                  <Badge variant={c.status === "approved" ? "default" : "outline"}>{c.status}</Badge>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {c.createdBy ?? "—"}
                  {c.closedBy && c.closedBy !== c.createdBy && ` · ${c.status} by ${c.closedBy}`}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.counted}/{c.lines}
                </TableCell>
                <TableCell className="text-right tabular-nums">{c.status === "approved" ? money(c.gainValue) : "—"}</TableCell>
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
