import type { Metadata } from "next"
import Form from "next/form"
import Link from "next/link"
import { Suspense } from "react"
import { ImportPricesDialog, MedicineDialog } from "@/components/inventory/medicine-dialogs"
import { StatusBadges } from "@/components/inventory/status-badges"
import { WriteOffExpiredDialog } from "@/components/inventory/stock-dialogs"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { getExpiring, listMedicines } from "@/lib/inventory"
import { expiresIn, formatMoney, formatQty, medicineStatus, today } from "@/lib/stock"

export const metadata: Metadata = { title: "Inventory · SmartPharma" }

export default function InventoryPage({ searchParams }: PageProps<"/inventory">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Inventory</h1>
        <Suspense fallback={<Skeleton className="h-9 w-48" />}>
          <Actions />
        </Suspense>
      </div>
      <Suspense fallback={null}>
        <ExpiringSoon />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Medicines searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function Actions() {
  const { role } = await getCurrentPharmacy()
  const canPrice = role !== "staff"
  return (
    <div className="flex gap-2">
      <Link href="/inventory/counts" className={buttonVariants({ variant: "outline" })}>
        Stock counts
      </Link>
      {canPrice && <ImportPricesDialog />}
      <MedicineDialog canPrice={canPrice} />
    </div>
  )
}

async function ExpiringSoon() {
  const { expiryWarningDays, role, currency } = await getCurrentPharmacy()
  const batches = await getExpiring(expiryWarningDays)
  if (batches.length === 0) return null
  const expired = batches.filter((b) => b.daysLeft < 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {batches.length} batch{batches.length > 1 && "es"} expired or expiring within {expiryWarningDays} days
        </CardTitle>
        {role !== "staff" && expired.length > 0 && (
          <CardAction>
            <WriteOffExpiredDialog
              batches={expired.length}
              units={expired.reduce((s, b) => s + b.quantity, 0)}
              value={formatMoney(
                expired.reduce((s, b) => s + b.quantity * (b.unitCost ?? 0), 0),
                currency,
              )}
            />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2 text-sm">
          {batches.slice(0, 5).map((b) => (
            <li key={b.batchId} className="flex flex-wrap items-center gap-x-2">
              <Link href={`/inventory/${b.medicineId}`} className="font-medium underline-offset-4 hover:underline">
                {b.medicineName}
              </Link>
              <span className="text-muted-foreground">
                batch {b.batchNumber} · {formatQty(b.quantity)} units · {b.expiryDate}
              </span>
              <StatusBadges statuses={[expiresIn(b.daysLeft)]} />
            </li>
          ))}
        </ul>
        {batches.length > 5 && <p className="mt-2 text-sm text-muted-foreground">and {batches.length - 5} more</p>}
      </CardContent>
    </Card>
  )
}

async function Medicines({ searchParams }: { searchParams: PageProps<"/inventory">["searchParams"] }) {
  const sp = await searchParams
  const search = typeof sp.search === "string" ? sp.search : ""
  const lowStock = sp.lowStock === "true"
  const page = Math.max(1, Number(sp.page) || 1)
  const [{ items, total, pageSize }, { expiryWarningDays, currency, timezone }] = await Promise.all([
    listMedicines({ search, lowStock, page }),
    getCurrentPharmacy(),
  ])
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const href = (p: number) => `/inventory?${new URLSearchParams({ ...(search && { search }), ...(lowStock && { lowStock: "true" }), page: String(p) })}`

  return (
    <div className="flex flex-col gap-4">
      <Form action="/inventory" className="flex flex-wrap items-center gap-3">
        <Input name="search" defaultValue={search} placeholder="Search name, generic, ATC or barcode" className="max-w-xs" aria-label="Search medicines" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="lowStock" value="true" defaultChecked={lowStock} className="size-4" />
          Low stock only
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline" })}>
          Filter
        </button>
      </Form>

      {items.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">
          {search || lowStock ? "No medicines match these filters." : "No medicines yet. Use “Add medicine” to start tracking stock."}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Medicine</TableHead>
              <TableHead>ATC</TableHead>
              <TableHead className="text-right">Stock</TableHead>
              <TableHead className="text-right">Min</TableHead>
              <TableHead className="text-right">Price</TableHead>
              <TableHead>Nearest expiry</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((m) => (
              <TableRow key={m.id}>
                <TableCell>
                  <Link href={`/inventory/${m.id}`} className="font-medium underline-offset-4 hover:underline">
                    {m.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {[m.genericName, m.strength, m.form].filter(Boolean).join(" · ")}
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs">{m.atcCode ?? "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(m.stock)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{m.minStock}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {m.sellingPrice == null ? <span className="text-amber-600 dark:text-amber-400">Not priced</span> : formatMoney(m.sellingPrice, currency)}
                </TableCell>
                <TableCell className="tabular-nums">{m.nearestExpiry ?? "—"}</TableCell>
                <TableCell>
                  <StatusBadges statuses={medicineStatus(m, expiryWarningDays, today(timezone))} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-end gap-3 text-sm" aria-label="Pagination">
          {page > 1 && <Link href={href(page - 1)}>← Previous</Link>}
          <span className="text-muted-foreground">
            Page {page} of {pages}
          </span>
          {page < pages && <Link href={href(page + 1)}>Next →</Link>}
        </nav>
      )}
    </div>
  )
}
