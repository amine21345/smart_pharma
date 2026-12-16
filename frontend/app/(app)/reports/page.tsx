import { Download, FileSearch } from "lucide-react"
import type { Metadata } from "next"
import Form from "next/form"
import Link from "next/link"
import { redirect } from "next/navigation"
import { Suspense } from "react"
import { PageHeader } from "@/components/page-header"
import { PrintButton } from "@/components/pos/print-button"
import { Button, buttonVariants } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { type Column, REPORTS, type ReportName, type Row, takes, totals } from "@/lib/report-specs"
import { type ReportParams, fetchReport, readParams } from "@/lib/reports"
import { formatMoney, formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Reports · SmartPharma" }

export default function ReportsPage({ searchParams }: PageProps<"/reports">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function Report({ searchParams }: { searchParams: PageProps<"/reports">["searchParams"] }) {
  const [sp, pharmacy] = await Promise.all([searchParams, getCurrentPharmacy()])
  if (pharmacy.role === "staff") redirect("/") // the backend refuses too
  const names = (Object.keys(REPORTS) as ReportName[]).filter((n) => !("owner" in REPORTS[n]) || pharmacy.role === "owner")
  const name = names.includes(sp.r as ReportName) ? (sp.r as ReportName) : "sales"
  const spec = REPORTS[name]
  const params = readParams(sp, pharmacy.timezone)
  const by = "groups" in spec ? (params.by && params.by in spec.groups ? params.by : Object.keys(spec.groups)[0]) : undefined
  const rows = await fetchReport(name, { ...params, by })
  const query = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ r: name, from: params.from, to: params.to, date: params.date ?? "", days: String(params.days) })
    if (by) q.set("by", by)
    for (const [k, v] of Object.entries(extra)) q.set(k, v)
    return q.toString()
  }

  return (
    <>
      <PageHeader
        title={spec.title}
        description={spec.description}
        actions={
          <>
            <a href={`/reports/export?${query({})}`} className={buttonVariants({ variant: "outline" })} download>
              <Download />
              Export CSV
            </a>
            <PrintButton />
          </>
        }
      >
        <p className="hidden text-sm print:block">
          {pharmacy.name} · {period(name, params)}
        </p>
      </PageHeader>

      <nav aria-label="Reports" className="flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--border)] [scrollbar-width:none] print:hidden">
        {names.map((n) => (
          <Link
            key={n}
            href={`/reports?${query({ r: n })}`}
            aria-current={n === name ? "page" : undefined}
            className="shrink-0 rounded-t-md border-b-2 border-transparent px-3 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:border-primary aria-[current=page]:text-foreground"
          >
            {REPORTS[n].title}
          </Link>
        ))}
      </nav>

      <Form action="/reports" className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3 shadow-xs print:hidden">
        <input type="hidden" name="r" value={name} />
        {takes(name, "range") && (
          <>
            <label className="flex flex-col gap-1 text-sm">
              From
              <Input type="date" name="from" defaultValue={params.from} required />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              To
              <Input type="date" name="to" defaultValue={params.to} required />
            </label>
          </>
        )}
        {takes(name, "date") && (
          <label className="flex flex-col gap-1 text-sm">
            At the end of
            <Input type="date" name="date" defaultValue={params.date} required />
          </label>
        )}
        {takes(name, "days") && (
          <label className="flex flex-col gap-1 text-sm">
            No sale for (days)
            <Input type="number" name="days" min={1} max={3650} defaultValue={params.days} className="w-32" required />
          </label>
        )}
        {"groups" in spec && (
          <label className="flex flex-col gap-1 text-sm">
            Group by
            <NativeSelect name="by" defaultValue={by}>
              {Object.entries(spec.groups).map(([value, text]) => (
                <NativeSelectOption key={value} value={value}>
                  {text}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        )}
        <Button type="submit" variant="outline">
          Show
        </Button>
      </Form>

      {rows.length === 0 ? (
        <Empty className="border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileSearch />
            </EmptyMedia>
            <EmptyTitle>Nothing in this period</EmptyTitle>
            <EmptyDescription>Try a wider date range or another report.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ReportTable columns={spec.columns} rows={rows} currency={pharmacy.currency} />
      )}
    </>
  )
}

function period(name: ReportName, p: ReportParams) {
  if (takes(name, "range")) return `${p.from} to ${p.to}`
  if (takes(name, "date")) return `end of ${p.date}`
  return `no sale in ${p.days} days`
}

function ReportTable({ columns, rows, currency }: { columns: Column[]; rows: Row[]; currency: string }) {
  const sum = totals(columns, rows)
  const show = (c: Column, v: string | number | null | undefined) => {
    if (v === null || v === undefined || v === "") return "—"
    if (c.kind === "money") return formatMoney(Number(v), currency)
    if (c.kind === "qty") return formatQty(Number(v))
    if (c.kind === "percent") return `${Number(v).toFixed(1)} %`
    if (c.kind === "days") return `${formatQty(Number(v))} d`
    return String(v)
  }
  const right = (c: Column) => (c.kind === "text" || c.kind === "date" ? "" : "text-right tabular-nums")
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {columns.map((c) => (
            <TableHead key={c.key} className={right(c)}>
              {c.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={String(r.key ?? r.medicineId ?? r.userId ?? i)}>
            {columns.map((c, j) => (
              <TableCell key={c.key} className={right(c)}>
                {j === 0 && r.medicineId ? (
                  <Link href={`/inventory/${r.medicineId}`} className="underline-offset-4 hover:underline">
                    {show(c, r[c.key])}
                  </Link>
                ) : (
                  show(c, r[c.key])
                )}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
      {Object.keys(sum).length > 0 && (
        <TableFooter>
          <TableRow>
            {columns.map((c, j) => (
              <TableCell key={c.key} className={`font-medium ${right(c)}`}>
                {j === 0 ? "Total" : c.key in sum ? show(c, sum[c.key]) : ""}
              </TableCell>
            ))}
          </TableRow>
        </TableFooter>
      )}
    </Table>
  )
}
