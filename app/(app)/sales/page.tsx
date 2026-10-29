import type { Metadata } from "next"
import Form from "next/form"
import Link from "next/link"
import { Suspense } from "react"
import { ImportSalesDialog, NewSaleDialog, ReturnSaleDialog, VoidSaleDialog } from "@/components/sales/sales-dialogs"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { listAllMedicines } from "@/lib/inventory"
import { type Sale, type SaleSource, listSales } from "@/lib/sales"
import { formatMoney, formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Sales · SmartPharma" }


export default function SalesPage({ searchParams }: PageProps<"/sales">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Sales</h1>
        <Suspense fallback={<Skeleton className="h-9 w-48" />}>
          <Actions />
        </Suspense>
      </div>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <History searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function Actions() {
  const [medicines, pharmacy] = await Promise.all([listAllMedicines(), getCurrentPharmacy()])
  return (
    <div className="flex gap-2">
      {pharmacy.role !== "staff" && <ImportSalesDialog />}
      <NewSaleDialog medicines={medicines.map(({ id, name, stock, sellingPrice }) => ({ id, name, stock, priced: sellingPrice != null }))} />
    </div>
  )
}

async function History({ searchParams }: { searchParams: PageProps<"/sales">["searchParams"] }) {
  const sp = await searchParams
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "")
  const from = str("from")
  const to = str("to")
  const source = (["app", "import"].includes(str("source")) ? str("source") : "") as SaleSource | ""
  const page = Math.max(1, Number(sp.page) || 1)
  const [{ items, total, pageSize }, pharmacy] = await Promise.all([
    listSales({ from, to, source: source || undefined, page }),
    getCurrentPharmacy(),
  ])
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: pharmacy.timezone })
  const href = (p: number) =>
    `/sales?${new URLSearchParams({ ...(from && { from }), ...(to && { to }), ...(source && { source }), page: String(p) })}`

  return (
    <div className="flex flex-col gap-4">
      <Form action="/sales" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          From
          <Input type="date" name="from" defaultValue={from} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          To
          <Input type="date" name="to" defaultValue={to} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Source
          <NativeSelect name="source" defaultValue={source}>
            <NativeSelectOption value="">All</NativeSelectOption>
            <NativeSelectOption value="app">Sold in the app</NativeSelectOption>
            <NativeSelectOption value="import">Imported history</NativeSelectOption>
          </NativeSelect>
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline" })}>
          Filter
        </button>
      </Form>

      <p className="text-sm text-muted-foreground">{total.toLocaleString("en-US")} sales</p>

      {items.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">
          {from || to || source ? "No sales match these filters." : "No sales yet. Use “New sale” or import past sales."}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Items</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead>By</TableHead>
              <TableHead className="text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((s) => (
              <TableRow key={s.id} className={s.voidedAt ? "text-muted-foreground line-through" : undefined}>
                <TableCell className="tabular-nums">
                  {s.receiptNumber ? (
                    <Link href={`/receipt/${s.id}`} target="_blank" className="underline-offset-4 hover:underline" title="Open the receipt">
                      {s.receiptNumber}
                    </Link>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{dateTime.format(new Date(s.soldAt))}</TableCell>
                <TableCell>
                  <Badge variant={s.source === "app" ? "secondary" : "outline"}>{s.source === "app" ? "App" : "Imported"}</Badge>
                </TableCell>
                <TableCell className="max-w-md whitespace-normal">
                  <ItemsSummary items={s.items} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(s.totalUnits)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatMoney(s.total ?? importedTotal(s.items), pharmacy.currency)}
                  {s.taxTotal ? <div className="text-xs text-muted-foreground">tax {formatMoney(s.taxTotal, pharmacy.currency)}</div> : null}
                  {s.returns.length > 0 && (
                    <div className="text-xs text-amber-700 dark:text-amber-400">
                      returned {formatMoney(s.returns.reduce((sum, r) => sum + r.refundAmount, 0), pharmacy.currency)}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground">{s.userName ?? "—"}</TableCell>
                <TableCell className="text-right">
                  {s.voidedAt ? (
                    <Badge variant="outline" className="no-underline">
                      Voided
                    </Badge>
                  ) : (
                    s.source === "app" && (
                      <div className="flex justify-end gap-1">
                        <ReturnSaleDialog saleId={s.id} items={s.items} refundMethods={pharmacy.paymentMethods} />
                        {pharmacy.role === "owner" && s.returns.length === 0 && <VoidSaleDialog saleId={s.id} />}
                      </div>
                    )
                  )}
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
            Page {page} of {pages.toLocaleString("en-US")}
          </span>
          {page < pages && <Link href={href(page + 1)}>Next →</Link>}
        </nav>
      )}
    </div>
  )
}

/** Imported history has line prices but no stored total; null when no line has a price. */
function importedTotal(items: Sale["items"]) {
  const priced = items.filter((i) => i.unitPrice != null)
  return priced.length ? priced.reduce((s, i) => s + i.quantity * i.unitPrice!, 0) : null
}

/** "Doliprane × 2, Ibuprofen × 1, +6 more": an imported day can hold every medicine. */
function ItemsSummary({ items }: { items: Sale["items"] }) {
  const byMedicine = new Map<string, { name: string; qty: number }>()
  for (const i of items) {
    const prev = byMedicine.get(i.medicineId)
    byMedicine.set(i.medicineId, { name: i.medicineName, qty: (prev?.qty ?? 0) + i.quantity }) // FEFO may split one line across batches
  }
  const lines = [...byMedicine.entries()]
  return (
    <span>
      {lines.slice(0, 3).map(([id, l], i) => (
        <span key={id}>
          {i > 0 && ", "}
          <Link href={`/inventory/${id}`} className="underline-offset-4 hover:underline">
            {l.name}
          </Link>{" "}
          × {formatQty(l.qty)}
        </span>
      ))}
      {lines.length > 3 && <span className="text-muted-foreground">, +{lines.length - 3} more</span>}
    </span>
  )
}
