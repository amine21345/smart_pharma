import type { Metadata } from "next"
import Link from "next/link"
import { Suspense } from "react"
import { Checkout } from "@/components/pos/checkout"
import { CloseTillDialog, OpenTillDialog } from "@/components/pos/till-dialogs"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { getCurrentPharmacy } from "@/lib/auth"
import { listAllMedicines } from "@/lib/inventory"
import { getCurrentSession } from "@/lib/pos"
import { formatMoney } from "@/lib/stock"

export const metadata: Metadata = { title: "Point of sale · SmartPharma" }

export default function PosPage() {
  return (
    <div className="flex flex-col gap-4 py-6">
      <Suspense fallback={<Skeleton className="h-[32rem] w-full" />}>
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
        <Header canSeeDay={canSeeDay} />
        <Card>
          <CardContent className="flex flex-col items-center gap-4 py-12 text-center">
            <p className="text-muted-foreground">Open your till to start taking payments.</p>
            <OpenTillDialog />
          </CardContent>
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
      <Header canSeeDay={canSeeDay}>
        <span className="text-sm text-muted-foreground">
          Till open since {opened} · {session.report.sales.count} sale{session.report.sales.count === 1 ? "" : "s"} · {money(session.report.sales.total)} · cash expected{" "}
          {money(session.expectedCash)}
        </span>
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

function Header({ canSeeDay, children }: { canSeeDay: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="text-2xl font-semibold">Point of sale</h1>
      <div className="ml-auto flex flex-wrap items-center gap-3">
        {children}
        {canSeeDay && (
          <Link href="/pos/day" className={buttonVariants({ variant: "ghost" })}>
            Day report
          </Link>
        )}
      </div>
    </div>
  )
}
