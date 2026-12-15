import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Suspense } from "react"
import { ReceiptActions } from "@/components/pos/receipt-actions"
import { ApiError } from "@/lib/api"
import { getCurrentPharmacy } from "@/lib/auth"
import { getSale } from "@/lib/sales"
import { formatMoney, formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Receipt · SmartPharma" }

// Outside the (app) layout: just the ticket, sized for 80 mm thermal printers.
export default function ReceiptPage({ params }: PageProps<"/receipt/[id]">) {
  return (
    <div className="flex min-h-svh flex-col items-center gap-4 bg-muted/40 py-6 print:block print:bg-white print:py-0">
      <style>{`@page { size: 80mm auto; margin: 0 }`}</style>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading receipt…</p>}>
        <Receipt params={params} />
      </Suspense>
    </div>
  )
}

async function Receipt({ params }: { params: PageProps<"/receipt/[id]">["params"] }) {
  const { id } = await params
  const [sale, pharmacy] = await Promise.all([
    getSale(id).catch((err) => {
      if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound()
      throw err
    }),
    getCurrentPharmacy(),
  ])
  const money = (n: number | null) => formatMoney(n, pharmacy.currency)
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "short", timeStyle: "short", timeZone: pharmacy.timezone }).format(new Date(sale.soldAt))

  // FEFO can split one medicine over several batches: print one line per medicine.
  const lines = new Map<string, { name: string; quantity: number; gross: number; discount: number }>()
  for (const i of sale.items) {
    const l = lines.get(i.medicineId) ?? { name: i.medicineName, quantity: 0, gross: 0, discount: 0 }
    lines.set(i.medicineId, { ...l, quantity: l.quantity + i.quantity, gross: l.gross + (i.gross ?? 0), discount: l.discount + (i.discount ?? 0) })
  }
  const paid = sale.payments.reduce((s, p) => s + p.amount, 0)

  return (
    <>
      <ReceiptActions saleId={sale.id} receiptNumber={sale.receiptNumber} />
      <article className="w-[80mm] bg-white p-3 font-mono text-[11px] leading-snug text-black shadow print:shadow-none">
        <header className="mb-2 text-center">
          <div className="text-sm font-bold">{pharmacy.name}</div>
          {pharmacy.address && <div>{pharmacy.address}</div>}
          {pharmacy.taxId && <div>Tax ID {pharmacy.taxId}</div>}
        </header>
        <div className="flex justify-between border-y border-dashed border-black py-1">
          <span>Receipt #{sale.receiptNumber ?? "—"}</span>
          <span>{when}</span>
        </div>
        {sale.userName && <div>Cashier: {sale.userName}</div>}
        {sale.voidedAt && <div className="my-1 text-center font-bold">*** VOIDED ***</div>}

        <table className="my-2 w-full">
          <tbody>
            {[...lines.values()].map((l) => (
              <tr key={l.name} className="align-top">
                <td className="pr-1">
                  {l.name}
                  <div>
                    {formatQty(l.quantity)} × {money(l.quantity ? l.gross / l.quantity : 0)}
                    {l.discount > 0 && ` (−${money(l.discount)})`}
                  </div>
                </td>
                <td className="text-right whitespace-nowrap">{money(Math.round((l.gross - l.discount) * 1000) / 1000)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="border-t border-dashed border-black pt-1">
          {(sale.discount ?? 0) > 0 && <Line label="Discounts" value={`−${money(sale.discount)}`} />}
          <Line label="TOTAL" value={money(sale.total)} bold />
          <Line label="of which tax" value={money(sale.taxTotal)} />
          {sale.payments.map((p, i) => (
            <Line key={i} label={p.method[0].toUpperCase() + p.method.slice(1)} value={money(p.amount)} />
          ))}
          {sale.payments.length > 0 && paid !== sale.total && <Line label="Paid" value={money(paid)} />}
        </div>
        {sale.prescriptionRef && <div className="mt-1">Prescription: {sale.prescriptionRef}</div>}
        {sale.returns.length > 0 && (
          <div className="mt-2 border-t border-dashed border-black pt-1">
            {sale.returns.map((r) => (
              <Line key={r.id} label={`Returned (${r.refundMethod})`} value={`−${money(r.refundAmount)}`} />
            ))}
          </div>
        )}
        {pharmacy.receiptFooter && <footer className="mt-3 text-center whitespace-pre-line">{pharmacy.receiptFooter}</footer>}
      </article>
    </>
  )
}

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? "text-sm font-bold" : ""}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  )
}
