import { CalendarDays, Store } from "lucide-react"
import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { PageHeader } from "@/components/page-header"
import { Checkout } from "@/components/pos/checkout"
import { CloseTillDialog, OpenTillDialog } from "@/components/pos/till-dialogs"
import { buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { getCurrentPharmacy } from "@/lib/auth"
import { listAllMedicines } from "@/lib/inventory"
import { getCurrentSession } from "@/lib/pos"
import { formatMoney } from "@/lib/stock"

export const metadata: Metadata = { title: "Point of sale · SmartPharma" }

export default function PosPage() {
  return (
    <div className="flex flex-col gap-6 py-6">
      <Suspense fallback={<Skeleton className="h-[32rem] w-full rounded-xl" />}>
        <Till />
      </Suspense>
    </div>
  )
}

async function Till() {
  const [pharmacy, session, medicines] = await Promise.all([getCurrentPharmacy(), getCurrentSession(), listAllMedicines()])
  const money = (n: number) => formatMoney(n, pharmacy.currency)
  const canSeeDay = pharmacy.role !== "staff"

  if (!session) {
    return (
      <>
        <Header canSeeDay={canSeeDay} status="Till closed" />
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Store />
              </EmptyMedia>
              <EmptyTitle>Your till is closed</EmptyTitle>
              <EmptyDescription>Open it with the cash in the drawer to start taking payments.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <OpenTillDialog />
            </EmptyContent>
          </Empty>
        </Card>
      </>
    )
  }

  // Unpriced medicines can't be sold, so the counter doesn't offer them.
  const sellable = medicines.flatMap((m) =>
    m.sellingPrice == null
      ? []
      : [
          {
            id: m.id,
            name: m.name,
            genericName: m.genericName,
            gtin: m.gtin,
            stock: m.stock,
            sellingPrice: m.sellingPrice,
            packSize: m.packSize,
            sellBy: m.sellBy,
            taxRate: m.taxRate,
            prescriptionRequired: m.prescriptionRequired,
          },
        ]
  )
  const opened = new Date(session.openedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: pharmacy.timezone })
  return (
    <>
      <Header
        canSeeDay={canSeeDay}
        status={
          <span className="inline-flex flex-wrap items-center gap-x-2 tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-medium text-success-foreground">
              <span className="size-2 rounded-full bg-success" aria-hidden />
              Till open since {opened}
            </span>
            <span>
              · {session.report.sales.count} sale{session.report.sales.count === 1 ? "" : "s"} · {money(session.report.sales.total)} · cash
              expected {money(session.expectedCash)}
            </span>
          </span>
        }
      >
        <CloseTillDialog sessionId={session.id} expectedCash={session.expectedCash} currency={pharmacy.currency} />
      </Header>
      <Checkout
        pharmacyId={pharmacy.id}
        medicines={sellable}
        currency={pharmacy.currency}
        paymentMethods={pharmacy.paymentMethods}
        discountLimit={pharmacy.role === "staff" ? pharmacy.maxStaffDiscountPercent : null}
      />
    </>
  )
}

function Header({ canSeeDay, status, children }: { canSeeDay: boolean; status: React.ReactNode; children?: React.ReactNode }) {
  return (
    <PageHeader
      title="Point of sale"
      description={status}
      actions={
        <>
          {canSeeDay && (
            <Link href="/pos/day" className={buttonVariants({ variant: "ghost" })}>
              <CalendarDays />
              Day report
            </Link>
          )}
          {children}
        </>
      }
    />
  )
}
