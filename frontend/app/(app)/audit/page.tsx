import { ScrollText } from "lucide-react"
import type { Metadata } from "next"
import Form from "next/form"
import Link from "next/link"
import { redirect } from "next/navigation"
import { Suspense } from "react"
import { PageHeader } from "@/components/page-header"
import { Button, buttonVariants } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AUDIT_ACTIONS, type AuditEntry, listAudit } from "@/lib/audit"
import { getCurrentPharmacy } from "@/lib/auth"

export const metadata: Metadata = { title: "Audit trail · SmartPharma" }


export default function AuditPage({ searchParams }: PageProps<"/audit">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <PageHeader
        title="Audit trail"
        description="Who changed prices, gave large discounts, voided or refunded sales, changed stock or roles. Entries can’t be edited or deleted."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <Entries searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

const str = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined)

async function Entries({ searchParams }: { searchParams: PageProps<"/audit">["searchParams"] }) {
  const [sp, pharmacy] = await Promise.all([searchParams, getCurrentPharmacy()])
  if (pharmacy.role !== "owner") redirect("/") // the backend refuses too
  const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: pharmacy.timezone })
  const filters = { action: str(sp.action), from: str(sp.from), to: str(sp.to), userId: str(sp.userId) }
  const page = Math.max(1, Number(str(sp.page)) || 1)
  const { items, total, pageSize } = await listAudit({ ...filters, page })
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const href = (p: number) => `/audit?${new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page: String(p) })}`

  return (
    <>
      <Form action="/audit" className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3 shadow-xs">
        <label className="flex flex-col gap-1 text-sm">
          Action
          <NativeSelect name="action" defaultValue={filters.action ?? ""}>
            <NativeSelectOption value="">All actions</NativeSelectOption>
            {Object.entries(AUDIT_ACTIONS).map(([value, label]) => (
              <NativeSelectOption key={value} value={value}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          From
          <Input type="date" name="from" defaultValue={filters.from} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          To
          <Input type="date" name="to" defaultValue={filters.to} />
        </label>
        {filters.userId && <input type="hidden" name="userId" value={filters.userId} />}
        <Button type="submit" variant="outline">
          Filter
        </Button>
        {(filters.action || filters.from || filters.to || filters.userId) && (
          <Link href="/audit" className={buttonVariants({ variant: "ghost" })}>
            Clear
          </Link>
        )}
      </Form>

      {items.length === 0 ? (
        <Empty className="border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ScrollText />
            </EmptyMedia>
            <EmptyTitle>No entries</EmptyTitle>
            <EmptyDescription>Nothing was recorded for these filters.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((e) => (
              <TableRow key={e.id} className="align-top">
                <TableCell className="whitespace-nowrap text-muted-foreground">{dateTime.format(new Date(e.createdAt))}</TableCell>
                <TableCell>
                  {e.userId ? (
                    <Link href={`/audit?userId=${e.userId}`} className="underline-offset-4 hover:underline">
                      {e.userName ?? "Deleted user"}
                    </Link>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>
                  <EntityLink entry={e}>{AUDIT_ACTIONS[e.action] ?? e.action}</EntityLink>
                </TableCell>
                <TableCell className="text-sm whitespace-normal text-muted-foreground">{details(e)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {pages > 1 && (
        <nav aria-label="Pagination" className="flex items-center justify-end gap-2 text-sm">
          {page > 1 && (
            <Link href={href(page - 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Previous
            </Link>
          )}
          <span className="text-muted-foreground">
            Page {page} of {pages}
          </span>
          {page < pages && (
            <Link href={href(page + 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Next
            </Link>
          )}
        </nav>
      )}
    </>
  )
}

function EntityLink({ entry, children }: { entry: AuditEntry; children: React.ReactNode }) {
  const id = entry.entityId
  const href =
    !id || entry.action === "medicine.delete"
      ? null
      : entry.entity === "medicine"
        ? `/inventory/${id}`
        : entry.entity === "sale"
          ? `/receipt/${id}`
          : entry.entity === "stock_count"
            ? `/inventory/counts/${id}`
            : entry.entity === "purchase_order" && entry.action !== "order.delete"
              ? `/purchase-orders/${id}`
              : entry.entity === "member"
                ? "/team"
                : null
  return href ? (
    <Link href={href} className="underline-offset-4 hover:underline">
      {children}
    </Link>
  ) : (
    <>{children}</>
  )
}

/** "sellingPrice: 11 → 13.2 · taxRate: 10" — lists are summarised by their length. */
function details(e: AuditEntry) {
  const fmt = (v: unknown) =>
    v === null || v === undefined ? "—" : Array.isArray(v) ? `${v.length} item${v.length === 1 ? "" : "s"}` : typeof v === "object" ? JSON.stringify(v) : String(v)
  const keys = [...new Set([...Object.keys(e.before ?? {}), ...Object.keys(e.after ?? {})])]
  return keys
    .map((k) => {
      const b = e.before?.[k]
      const a = e.after?.[k]
      if (e.before && k in e.before && e.after && k in e.after) return `${k}: ${fmt(b)} → ${fmt(a)}`
      return `${k}: ${fmt(e.after && k in e.after ? a : b)}`
    })
    .join(" · ")
}
