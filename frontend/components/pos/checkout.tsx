"use client"

import { Minus, Plus, ScanBarcode, ShoppingBasket, X } from "lucide-react"
import Link from "next/link"
import { useId, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react"
import { checkout } from "@/app/(app)/pos/actions"
import { CameraScan, isGsKey } from "@/components/scan-input"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { GS, parseGs1, sameGtin, scanGtin } from "@/lib/gs1"
import { type Discount, PricingError, priceSale } from "@/lib/pricing"
import { formatMoney, formatQty } from "@/lib/stock"

export type PosMedicine = {
  id: string
  name: string
  genericName: string | null
  gtin: string | null
  stock: number
  sellingPrice: number
  packSize: number
  sellBy: "unit" | "pack"
  taxRate: number
  prescriptionRequired: boolean
}
type Line = { medicineId: string; quantity: number; discount?: Discount }
type Cart = { lines: Line[]; discount?: Discount; prescriptionRef: string }
type Held = Cart & { heldAt: string }

const EMPTY: Cart = { lines: [], prescriptionRef: "" }
const MAX_MATCHES = 8
const round3 = (n: number) => Math.round(n * 1000) / 1000

const HELD_EVENT = "sp-held-carts"

/** Held carts live in this browser only: a customer steps aside, the next one is served. */
function useHeld(pharmacyId: string) {
  const key = `sp_held_carts_${pharmacyId}`
  const raw = useSyncExternalStore(
    (onChange) => {
      window.addEventListener("storage", onChange)
      window.addEventListener(HELD_EVENT, onChange)
      return () => {
        window.removeEventListener("storage", onChange)
        window.removeEventListener(HELD_EVENT, onChange)
      }
    },
    () => {
      try {
        return localStorage.getItem(key) ?? "[]"
      } catch {
        return "[]"
      }
    },
    () => "[]"
  )
  const held = useMemo<Held[]>(() => {
    try {
      return JSON.parse(raw)
    } catch {
      return []
    }
  }, [raw])
  /** False when the browser refuses storage (e.g. private mode): then the cart is not held. */
  const save = (next: Held[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      return false
    }
    window.dispatchEvent(new Event(HELD_EVENT))
    return true
  }
  return [held, save] as const
}

export function Checkout({
  pharmacyId,
  medicines,
  currency,
  paymentMethods,
  discountLimit,
}: {
  pharmacyId: string
  medicines: PosMedicine[]
  currency: string
  paymentMethods: string[]
  discountLimit: number | null // staff: max % without an owner/pharmacist; null = no limit
}) {
  const id = useId()
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  const [cart, setCart] = useState<Cart>(EMPTY)
  const [payments, setPayments] = useState<{ method: string; amount: string }[]>([])
  const [cashGiven, setCashGiven] = useState("")
  const [notice, setNotice] = useState<{ error?: string; done?: { saleId: string; receiptNumber: number } }>({})
  const [pending, startTransition] = useTransition()
  const [held, setHeld] = useHeld(pharmacyId)
  const byId = new Map(medicines.map((m) => [m.id, m]))
  const money = (n: number) => formatMoney(n, currency)

  const q = query.trim().toLowerCase()
  const matches = q
    ? medicines.filter((m) => sameGtin(m.gtin, q) || m.name.toLowerCase().includes(q) || m.genericName?.toLowerCase().includes(q)).slice(0, MAX_MATCHES)
    : []

  const setLines = (fn: (lines: Line[]) => Line[]) => setCart((c) => ({ ...c, lines: fn(c.lines) }))
  const step = (m: PosMedicine) => (m.sellBy === "pack" ? m.packSize : 1)

  function setQuantity(medicineId: string, quantity: number) {
    const m = byId.get(medicineId)!
    if (quantity > m.stock) {
      setNotice({ error: `Only ${formatQty(m.stock)} of ${m.name} left` })
      quantity = m.stock
    }
    setLines((ls) => (quantity <= 0 ? ls.filter((l) => l.medicineId !== medicineId) : ls.map((l) => (l.medicineId === medicineId ? { ...l, quantity } : l))))
  }

  function add(m: PosMedicine) {
    setNotice({})
    setQuery("")
    search.current?.focus()
    if (m.stock <= 0) return setNotice({ error: `${m.name} is out of stock` })
    const existing = cart.lines.find((l) => l.medicineId === m.id)
    if (existing) return setQuantity(m.id, existing.quantity + step(m))
    setLines((ls) => [...ls, { medicineId: m.id, quantity: Math.min(step(m), m.stock) }])
  }

  // A plain barcode or a pack's DataMatrix (its GTIN); FEFO picks the batch, so batch and expiry are not used here.
  const byCode = (raw: string) => {
    const gtin = scanGtin(raw)
    return medicines.find((m) => sameGtin(m.gtin, gtin))
  }

  // Scanners type the barcode and press Enter: an exact barcode wins, otherwise the first match.
  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (isGsKey(e)) {
      e.preventDefault()
      return setQuery((v) => v + GS)
    }
    if (e.key !== "Enter") return
    e.preventDefault()
    const pick = byCode(query) ?? (parseGs1(query) ? undefined : matches[0])
    if (pick) add(pick)
    else if (q) setNotice({ error: `Nothing matches "${scanGtin(query)}"` })
  }

  function onCamera(raw: string) {
    const pick = byCode(raw)
    if (pick) add(pick)
    else setNotice({ error: `No medicine has the barcode ${scanGtin(raw)}` })
  }

  let priced: ReturnType<typeof priceSale> | null = null
  let pricingError: string | undefined
  try {
    priced = priceSale(
      cart.lines.map((l) => ({ ...byId.get(l.medicineId)!, quantity: l.quantity, discount: l.discount })),
      cart.discount
    )
  } catch (err) {
    if (!(err instanceof PricingError)) throw err
    pricingError = err.message
  }
  const total = priced?.total ?? 0
  const needsRx = cart.lines.some((l) => byId.get(l.medicineId)?.prescriptionRequired)
  const overLimit = discountLimit !== null && (priced?.discountPercent ?? 0) > discountLimit

  // Payments default to one row covering the total; the cashier splits from there.
  const rows = payments.length ? payments : [{ method: paymentMethods[0], amount: total ? String(total) : "" }]
  const paid = round3(rows.reduce((s, p) => s + (Number(p.amount) || 0), 0))
  const remaining = round3(total - paid)
  const cashRow = rows.find((p) => p.method === "cash")
  const change = cashRow && cashGiven !== "" ? round3(Number(cashGiven) - (Number(cashRow.amount) || 0)) : null
  const setRow = (i: number, patch: Partial<{ method: string; amount: string }>) => setPayments(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  const canPay =
    cart.lines.length > 0 && !!priced && !pricingError && remaining === 0 && (!needsRx || cart.prescriptionRef.trim() !== "") && (change ?? 0) >= 0

  function reset() {
    setCart(EMPTY)
    setPayments([])
    setCashGiven("")
    search.current?.focus()
  }

  function pay() {
    startTransition(async () => {
      const result = await checkout({
        items: cart.lines,
        discount: cart.discount,
        payments: rows.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: Number(p.amount) })),
        prescriptionRef: cart.prescriptionRef.trim() || undefined,
      })
      if (result.error) return setNotice({ error: result.error })
      setNotice({ done: { saleId: result.saleId!, receiptNumber: result.receiptNumber! } })
      reset()
    })
  }

  function hold() {
    if (!setHeld([...held, { ...cart, heldAt: new Date().toISOString() }])) {
      return setNotice({ error: "This browser won't store carts (private mode?), so the cart was kept." })
    }
    reset()
  }

  function resume(i: number) {
    const { lines, discount, prescriptionRef } = held[i]
    setCart({ lines, discount, prescriptionRef })
    setPayments([])
    setHeld(held.filter((_, j) => j !== i))
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <div className="flex flex-col gap-4">
        <div className="relative">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <ScanBarcode className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                ref={search}
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKey}
                placeholder="Scan a barcode or type a name, then Enter"
                aria-label="Scan or search"
                className="h-12 pl-11 text-base shadow-sm md:text-base"
              />
            </div>
            <CameraScan onScan={onCamera} />
          </div>
          {matches.length > 0 && (
            <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border bg-popover py-1 shadow-lg">
              {matches.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => add(m)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted"
                  >
                    <span>
                      {m.name}
                      {m.genericName && <span className="text-muted-foreground"> · {m.genericName}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {money(m.sellingPrice)} · {formatQty(m.stock)} left
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {notice.error && (
          <Alert variant="destructive">
            <AlertDescription>{notice.error}</AlertDescription>
          </Alert>
        )}
        {notice.done && (
          <Alert>
            <AlertDescription className="flex flex-wrap items-center gap-3">
              Sale complete · receipt #{notice.done.receiptNumber}
              <Link href={`/receipt/${notice.done.saleId}`} target="_blank" className={buttonVariants({ size: "sm", variant: "outline" })}>
                Print receipt
              </Link>
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader className="border-b">
            <CardTitle>Cart</CardTitle>
            <CardAction className="self-center text-sm text-muted-foreground tabular-nums">
              {cart.lines.length} item{cart.lines.length === 1 ? "" : "s"}
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {cart.lines.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
                <ShoppingBasket className="size-8 text-muted-foreground/60" aria-hidden />
                <p>Cart is empty. Scan or search to add items.</p>
              </div>
            ) : (
              cart.lines.map((l, i) => {
                const m = byId.get(l.medicineId)!
                const p = priced?.lines[i]
                return (
                  <div key={l.medicineId} className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b pb-3 last:border-0 last:pb-0">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-medium">
                        {m.name}
                        {m.prescriptionRequired && <Badge variant="outline">Rx</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {money(m.sellingPrice)}
                        {m.packSize > 1 && ` per pack of ${m.packSize}`} · {formatQty(m.stock)} in stock
                      </div>
                      <LineDiscount
                        id={`${id}-d${i}`}
                        value={l.discount}
                        onChange={(discount) => setLines((ls) => ls.map((x) => (x.medicineId === l.medicineId ? { ...x, discount } : x)))}
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <Button type="button" size="icon-sm" variant="outline" aria-label={`One less ${m.name}`} onClick={() => setQuantity(m.id, l.quantity - step(m))}>
                        <Minus />
                      </Button>
                      <Input
                        type="number"
                        min={0.01}
                        step={0.01}
                        value={l.quantity}
                        onChange={(e) => setQuantity(m.id, Number(e.target.value))}
                        className="w-20 text-center tabular-nums"
                        aria-label={`Quantity of ${m.name} (units)`}
                      />
                      <Button type="button" size="icon-sm" variant="outline" aria-label={`One more ${m.name}`} onClick={() => setQuantity(m.id, l.quantity + step(m))}>
                        <Plus />
                      </Button>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-24 text-right tabular-nums">
                        {p ? money(p.net) : "—"}
                        {p && p.discount > 0 && <div className="text-xs text-muted-foreground line-through">{money(p.gross)}</div>}
                      </div>
                      <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${m.name}`} onClick={() => setQuantity(m.id, 0)}>
                        <X />
                      </Button>
                    </div>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={cart.lines.length === 0} onClick={hold}>
            Hold cart
          </Button>
          <Button type="button" variant="ghost" disabled={cart.lines.length === 0} onClick={reset}>
            Clear
          </Button>
          {held.map((h, i) => (
            <Button key={h.heldAt} type="button" variant="secondary" size="sm" disabled={cart.lines.length > 0} onClick={() => resume(i)}>
              Resume {new Date(h.heldAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} ({h.lines.length} items)
            </Button>
          ))}
        </div>
      </div>

      <Card className="h-fit lg:sticky lg:top-20">
        <CardHeader className="border-b">
          <CardTitle>Payment</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <dl className="flex flex-col gap-1 text-sm">
            <Row label="Subtotal" value={money(priced?.gross ?? 0)} />
            {(priced?.discount ?? 0) > 0 && <Row label="Discounts" value={`− ${money(priced!.discount)}`} />}
            <Row label="of which tax" value={money(priced?.taxTotal ?? 0)} muted />
            <div className="mt-2 flex items-baseline justify-between rounded-lg bg-secondary px-3 py-2.5 text-secondary-foreground">
              <dt className="text-sm font-medium">Total</dt>
              <dd className="text-2xl font-semibold tracking-tight tabular-nums">{money(total)}</dd>
            </div>
          </dl>

          <LineDiscount id={`${id}-sale`} label="Discount on total" value={cart.discount} onChange={(discount) => setCart((c) => ({ ...c, discount }))} />
          {pricingError && <p className="text-sm text-destructive">{pricingError}</p>}
          {overLimit && (
            <p className="text-sm text-warning-foreground">
              Discounts above {discountLimit}% need an owner or pharmacist; this sale will be refused.
            </p>
          )}

          {needsRx && (
            <label className="flex flex-col gap-1 text-sm">
              Prescription reference
              <Input
                value={cart.prescriptionRef}
                maxLength={100}
                onChange={(e) => setCart((c) => ({ ...c, prescriptionRef: e.target.value }))}
                placeholder="Number on the prescription"
              />
              <span className="text-xs text-muted-foreground">Only the reference is stored, no medical details.</span>
            </label>
          )}

          <div className="flex flex-col gap-2">
            {rows.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <NativeSelect value={p.method} onChange={(e) => setRow(i, { method: e.target.value })} aria-label={`Payment ${i + 1} method`} className="w-28">
                  {paymentMethods.map((m) => (
                    <NativeSelectOption key={m} value={m}>
                      {m}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Input
                  type="number"
                  min={0}
                  step={0.001}
                  value={p.amount}
                  onChange={(e) => setRow(i, { amount: e.target.value })}
                  aria-label={`Payment ${i + 1} amount`}
                  className="tabular-nums"
                />
                {rows.length > 1 && (
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove payment ${i + 1}`} onClick={() => setPayments(rows.filter((_, j) => j !== i))}>
                    <X />
                  </Button>
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              disabled={remaining <= 0}
              onClick={() => setPayments([...rows, { method: paymentMethods.find((m) => m !== rows.at(-1)?.method) ?? paymentMethods[0], amount: String(remaining) }])}
            >
              Split payment
            </Button>
            {remaining !== 0 && cart.lines.length > 0 && (
              <p className={`text-sm ${remaining > 0 ? "text-warning-foreground" : "text-destructive"}`}>
                {remaining > 0 ? `${money(remaining)} still to pay` : `${money(-remaining)} too much`}
              </p>
            )}
          </div>

          {cashRow && (
            <label className="flex flex-col gap-1 text-sm">
              Cash given
              <Input type="number" min={0} step={0.001} value={cashGiven} onChange={(e) => setCashGiven(e.target.value)} className="tabular-nums" />
              {change !== null && (
                <span className={change < 0 ? "text-destructive" : "font-medium"}>
                  {change < 0 ? `${money(-change)} short` : `Change: ${money(change)}`}
                </span>
              )}
            </label>
          )}

          <Button type="button" size="lg" disabled={!canPay || pending} onClick={pay}>
            {pending ? "Saving…" : `Complete sale · ${money(total)}`}
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={`flex justify-between ${muted ? "text-muted-foreground" : ""}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  )
}

/** Percent or amount; an empty value removes the discount. */
function LineDiscount({ id, label = "Discount", value, onChange }: { id: string; label?: string; value?: Discount; onChange: (d?: Discount) => void }) {
  const type = value?.type ?? "percent"
  return (
    <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
      <label htmlFor={id}>{label}</label>
      <Input
        id={id}
        type="number"
        min={0}
        step={0.001}
        value={value?.value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? undefined : { type, value: Number(e.target.value) })}
        className="h-7 w-20 text-xs tabular-nums"
      />
      <NativeSelect
        size="sm"
        value={type}
        onChange={(e) => value && onChange({ ...value, type: e.target.value as Discount["type"] })}
        aria-label={`${label} type`}
        className="text-xs"
      >
        <NativeSelectOption value="percent">%</NativeSelectOption>
        <NativeSelectOption value="amount">amount</NativeSelectOption>
      </NativeSelect>
    </div>
  )
}
