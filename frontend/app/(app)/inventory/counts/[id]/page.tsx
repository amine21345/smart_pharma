import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Suspense } from "react"
import { CloseCountDialog, CountLines } from "@/components/inventory/count-dialogs"
import { CountStatusBadge } from "@/components/inventory/status-badges"
import { BackLink, PageHeader } from "@/components/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError } from "@/lib/api"
import { getCurrentPharmacy } from "@/lib/auth"
import { getCount } from "@/lib/stock-counts"
import { formatMoney, formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Stock count · SmartPharma" }

export default function CountPage({ params, searchParams }: PageProps<"/inventory/counts/[id]">) {
  return (
    <div className="flex flex-col gap-6 py-6">
      <BackLink href="/inventory/counts">Stock counts</BackLink>
      <Suspense
        fallback={
          <div className="flex flex-col gap-6">
            <Skeleton className="h-14 w-full max-w-lg rounded-xl" />
            <Skeleton className="h-[3.75rem] w-full rounded-xl" />
            <Skeleton className="h-96 w-full rounded-xl" />
          </div>
        }
      >
        <CountDetail params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function CountDetail({
  params,
  searchParams,
}: {
  params: PageProps<"/inventory/counts/[id]">["params"]
  searchParams: PageProps<"/inventory/counts/[id]">["searchParams"]
}) {
  const [{ id }, sp, pharmacy] = await Promise.all([params, searchParams, getCurrentPharmacy()])
  const canManage = pharmacy.role !== "staff"
  const review = canManage && sp.review === "true"
  const count = await getCount(id, review).catch((err) => {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound()
    throw err
  })
  const open = count.status === "open"
  const counted = count.lines.filter((l) => l.counted !== null).length
  const money = (n: number) => formatMoney(n, pharmacy.currency)
  const values = Object.fromEntries(
    count.lines.filter((l) => l.differenceValue != null && l.differenceValue !== 0).map((l) => [l.id, money(l.differenceValue!)]),
  )
  const differing = count.lines.filter((l) => l.difference != null && l.difference !== 0)
  const net = differing.reduce((s, l) => s + (l.differenceValue ?? 0), 0)

  return (
    <>
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            {count.scope} <CountStatusBadge status={count.status} />
          </span>
        }
        description={
          <>
            {counted} of {count.lines.length} batches counted
            {open && !count.revealed && ". Enter what you see on the shelf: expected quantities stay hidden while counting."}
          </>
        }
        actions={
          open &&
          canManage && (
            <>
              <Link
                href={review ? `/inventory/counts/${id}` : `/inventory/counts/${id}?review=true`}
                className={buttonVariants({ variant: "outline" })}
              >
                {review ? "Back to counting" : "Review differences"}
              </Link>
              <CloseCountDialog countId={id} action="cancel" description="Nothing changes in stock. The counted lines are kept in history." />
              {review && (
                <CloseCountDialog
                  countId={id}
                  action="approve"
                  disabled={counted < count.lines.length}
                  description={`${differing.length} batch${differing.length === 1 ? "" : "es"} will be adjusted (net ${money(net)} at cost). Each difference is applied to today’s stock, so sales made since counting are not counted as losses.`}
                />
              )}
            </>
          )
        }
      >
        {count.note && <p className="mt-1 text-sm text-muted-foreground">{count.note}</p>}
        {open && (
          <Progress
            value={count.lines.length ? (counted / count.lines.length) * 100 : 0}
            aria-label="Batches counted"
            className="mt-3 max-w-md"
          />
        )}
      </PageHeader>
      {review && counted < count.lines.length && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning-foreground">
          {formatQty(count.lines.length - counted)} batches still to count before approving. Enter 0 for a batch that isn’t on the shelf.
          Clear a line’s number to have it recounted.
        </p>
      )}
      <CountLines countId={id} lines={count.lines} open={open} revealed={count.revealed} money={values} />
    </>
  )
}
