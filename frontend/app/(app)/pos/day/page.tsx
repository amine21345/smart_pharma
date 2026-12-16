import { ChevronLeft } from "lucide-react"
import type { Metadata } from "next"
import Form from "next/form"
import Link from "next/link"
import { Suspense } from "react"
import { PageHeader } from "@/components/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentPharmacy } from "@/lib/auth"
import { type MethodAmount, getDayReport } from "@/lib/pos"
import { formatMoney } from "@/lib/stock"

export const metadata: Metadata = { title: "Day report · SmartPharma" }

export default function DayReportPage({ searchParams }: PageProps<"/pos/day">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <Link href="/pos" className="-mb-2 inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" />
        Point of sale
      </Link>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function Report({ searchParams }: { searchParams: PageProps<"/pos/day">["searchParams"] }) {
  const sp = await searchParams
  const date = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : undefined
  const [day, pharmacy] = await Promise.all([getDayReport(date), getCurrentPharmacy()])
  const money = (n: number | null) => formatMoney(n, pharmacy.currency)
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: pharmacy.timezone })
  const r = day.report

  return (
    <>
      <PageHeader
        title={`Day report · ${day.date}`}
        description="Sales, returns and cash per till for one day."
        actions={
          <Form action="/pos/day" className="flex items-end gap-2">
            <Input type="date" name="date" defaultValue={day.date} aria-label="Day" />
            <button type="submit" className={buttonVariants({ variant: "outline" })}>
              Show
            </button>
          </Form>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Sales</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-y-1 text-sm">
              <dt>Sales</dt>
              <dd className="text-right tabular-nums">{r.sales.count}</dd>
              <dt>Before discounts</dt>
              <dd className="text-right tabular-nums">{money(r.sales.gross)}</dd>
              <dt>Discounts</dt>
              <dd className="text-right tabular-nums">− {money(r.sales.discount)}</dd>
              <dt className="font-medium">Total sold</dt>
              <dd className="text-right font-medium tabular-nums">{money(r.sales.total)}</dd>
              <dt className="text-muted-foreground">of which tax</dt>
              <dd className="text-right tabular-nums text-muted-foreground">{money(r.sales.tax)}</dd>
              <dt>Returns ({r.returns.count})</dt>
              <dd className="text-right tabular-nums">− {money(r.returns.amount)}</dd>
              <dt className="text-muted-foreground">Voided sales</dt>
              <dd className="text-right tabular-nums text-muted-foreground">{r.sales.voided}</dd>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>By payment method</CardTitle>
          </CardHeader>
          <CardContent>
            <MethodTable payments={r.payments} refunds={r.refunds} money={money} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Tills</CardTitle>
        </CardHeader>
        <CardContent>
          {day.sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No till was opened this day.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cashier</TableHead>
                  <TableHead>Open</TableHead>
                  <TableHead className="text-right">Starting cash</TableHead>
                  <TableHead className="text-right">Expected</TableHead>
                  <TableHead className="text-right">Counted</TableHead>
                  <TableHead className="text-right">Difference</TableHead>
                  <TableHead>Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {day.sessions.map((s) => {
                  const diff =
                    s.countedCash == null || s.expectedCash == null ? null : Math.round((s.countedCash - s.expectedCash) * 1000) / 1000
                  return (
                    <TableRow key={s.id}>
                      <TableCell>{s.userName ?? "—"}</TableCell>
                      <TableCell className="tabular-nums">
                        {time.format(new Date(s.openedAt))} – {s.closedAt ? time.format(new Date(s.closedAt)) : "still open"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.openingFloat)}</TableCell>
                      <TableCell className="text-right tabular-nums">{s.closedAt ? money(s.expectedCash) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(s.countedCash)}</TableCell>
                      <TableCell className={`text-right tabular-nums ${diff ? "text-destructive" : ""}`}>{diff == null ? "—" : money(diff)}</TableCell>
                      <TableCell className="text-muted-foreground">{s.note ?? ""}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}

function MethodTable({ payments, refunds, money }: { payments: MethodAmount[]; refunds: MethodAmount[]; money: (n: number) => string }) {
  const methods = [...new Set([...payments, ...refunds].map((p) => p.method))].sort()
  if (methods.length === 0) return <p className="text-sm text-muted-foreground">No payments this day.</p>
  const amount = (list: MethodAmount[], m: string) => list.find((p) => p.method === m)?.amount ?? 0
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Method</TableHead>
          <TableHead className="text-right">Taken</TableHead>
          <TableHead className="text-right">Refunded</TableHead>
          <TableHead className="text-right">Net</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {methods.map((m) => (
          <TableRow key={m}>
            <TableCell className="capitalize">{m}</TableCell>
            <TableCell className="text-right tabular-nums">{money(amount(payments, m))}</TableCell>
            <TableCell className="text-right tabular-nums">{money(amount(refunds, m))}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">
              {money(Math.round((amount(payments, m) - amount(refunds, m)) * 1000) / 1000)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
