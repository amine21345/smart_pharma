"use client"

import { useEffect, useId, useRef, useState, useTransition } from "react"
import { closeCount, countLine, createCount } from "@/app/(app)/inventory/counts/actions"
import { FormDialog } from "@/components/form-dialog"
import { CameraScan, isGsKey } from "@/components/scan-input"
import { Badge } from "@/components/ui/badge"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import type { CountLine } from "@/lib/stock-counts"
import { GS, parseGs1, sameGtin } from "@/lib/gs1"
import { formatQty } from "@/lib/stock"

const SCOPES = {
  full: "Full count: every batch with stock",
  location: "One location (shelf, fridge…)",
  stale: "Cycle count: medicines not counted in 90 days",
  medicines: "Chosen medicines",
} as const

/** Owner/pharmacist. Only one count can be open at a time. */
export function NewCountDialog({ medicines, disabled }: { medicines: { id: string; name: string }[]; disabled?: boolean }) {
  return (
    <FormDialog
      trigger="New count"
      disabled={disabled}
      title="Start a stock count"
      description="Takes the batches with stock in the scope. Counters won’t see the expected quantities. Sales can go on during the count."
      submitLabel="Start counting"
      action={createCount}
    >
      {({ id, values: v }) => <ScopeFields id={id} values={v} medicines={medicines} />}
    </FormDialog>
  )
}

function ScopeFields({
  id,
  values: v,
  medicines,
}: {
  id: string
  values?: Record<string, string>
  medicines: { id: string; name: string }[]
}) {
  const [scope, setScope] = useState(v?.scope ?? "full")
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-scope`}>What to count</FieldLabel>
        <NativeSelect id={`${id}-scope`} name="scope" value={scope} onChange={(e) => setScope(e.target.value)} className="w-full">
          {Object.entries(SCOPES).map(([value, label]) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {scope === "location" && (
        <Field>
          <FieldLabel htmlFor={`${id}-location`}>Location</FieldLabel>
          <Input id={`${id}-location`} name="location" required maxLength={50} defaultValue={v?.location} />
          <FieldDescription>As written on the batches (case doesn’t matter).</FieldDescription>
        </Field>
      )}
      {scope === "medicines" && (
        <Field>
          <FieldLabel htmlFor={`${id}-medicineIds`}>Medicines</FieldLabel>
          <select
            id={`${id}-medicineIds`}
            name="medicineIds"
            multiple
            required
            size={8}
            className="w-full rounded-md border bg-transparent p-1 text-sm"
          >
            {medicines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <FieldDescription>Ctrl/⌘-click to pick several.</FieldDescription>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
        <Input id={`${id}-note`} name="note" maxLength={300} defaultValue={v?.note} />
      </Field>
    </>
  )
}

export function CloseCountDialog({
  countId,
  action,
  description,
  disabled,
}: {
  countId: string
  action: "approve" | "cancel"
  description: string
  disabled?: boolean
}) {
  const approve = action === "approve"
  return (
    <FormDialog
      trigger={approve ? "Approve count" : "Cancel count"}
      triggerVariant={approve ? "default" : "outline"}
      disabled={disabled}
      title={approve ? "Approve this count?" : "Cancel this count?"}
      description={description}
      submitLabel={approve ? "Approve and adjust stock" : "Cancel count"}
      submitVariant={approve ? "default" : "destructive"}
      action={closeCount.bind(null, countId, action)}
    />
  )
}

/**
 * The counting screen. The search box filters by medicine, batch number or barcode: a plain barcode
 * narrows the list to that medicine's batches, a pack's DataMatrix (GTIN + batch + expiry) selects
 * its batch and focuses its count.
 */
export function CountLines({
  countId,
  lines,
  open,
  revealed,
  money,
}: {
  countId: string
  lines: CountLine[]
  open: boolean
  revealed: boolean
  money: Record<string, string> // preformatted difference values by line id (currency is server-side)
}) {
  const id = useId()
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  // A DataMatrix scan selects the batch it names (and focuses its count), or says why it can't.
  const [scan, setScan] = useState<{ lineIds: string[]; focus?: string; note: string; error?: boolean }>()
  const q = query.trim().toLowerCase()
  const shown = scan
    ? lines.filter((l) => scan.lineIds.includes(l.id))
    : q
      ? lines.filter((l) => l.medicineName.toLowerCase().includes(q) || l.batchNumber.toLowerCase().includes(q) || sameGtin(l.gtin, q))
      : lines

  useEffect(() => {
    if (scan?.focus) document.getElementById(`${id}-${scan.focus}`)?.focus()
  }, [id, scan])

  function onScan(raw: string) {
    const s = parseGs1(raw)
    if (!s?.gtin) return false // a plain barcode or a search: the filter above handles it
    const product = lines.filter((l) => sameGtin(l.gtin, s.gtin))
    const sameBatch = product.filter((l) => !!s.batch && l.batchNumber.trim().toLowerCase() === s.batch.trim().toLowerCase())
    const hit = sameBatch.find((l) => l.expiryDate === s.expiry) ?? sameBatch[0]
    const read = `batch ${s.batch ?? "?"}, exp. ${s.expiry ?? "?"}`
    setQuery("")
    if (hit) setScan({ lineIds: [hit.id], focus: hit.id, note: `Scanned ${read}. Enter the units you count.` })
    else if (product.length)
      setScan({ lineIds: product.map((l) => l.id), note: `${read} of ${product[0].medicineName} isn’t in this count. If it’s on the shelf, receive or adjust it after the count.`, error: true })
    else setScan({ lineIds: [], note: `No batch in this count has the GTIN ${s.gtin} (${read}).`, error: true })
    return true
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 shadow-xs">
        <div className="flex w-full max-w-md gap-2">
          <Input
            ref={search}
            placeholder="Scan a pack, or search medicine or batch"
            value={query}
            onChange={(e) => {
              setScan(undefined)
              setQuery(e.target.value)
            }}
            onKeyDown={(e) => {
              if (isGsKey(e)) {
                e.preventDefault()
                setQuery((v) => v + GS)
              } else if (e.key === "Enter" && onScan(query)) e.preventDefault()
            }}
            autoFocus
          />
          <CameraScan
            onScan={(raw) => {
              if (!onScan(raw)) setQuery(raw.trim())
            }}
          />
        </div>
        {scan && <p className={scan.error ? "w-full text-sm text-destructive" : "w-full text-sm text-muted-foreground"}>{scan.note}</p>}
      </div>
      <ul className="divide-y rounded-xl border bg-card shadow-xs">
        {shown.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
            <div className="min-w-48 flex-1">
              <p className="font-medium">{l.medicineName}</p>
              <p className="text-sm text-muted-foreground">
                batch <span className="font-mono">{l.batchNumber}</span> · exp. {l.expiryDate}
                {l.location && ` · ${l.location}`}
                {l.recalled && (
                  <Badge variant="destructive" className="ml-2">
                    recalled
                  </Badge>
                )}
              </p>
            </div>
            {revealed && (
              <div className="text-sm tabular-nums">
                <span className="text-muted-foreground">expected </span>
                {l.expected == null ? "—" : formatQty(l.expected)}
                {l.difference != null && l.difference !== 0 && (
                  <span className={l.difference < 0 ? "ml-2 font-medium text-destructive" : "ml-2 font-medium text-success-foreground"}>
                    {l.difference > 0 ? "+" : ""}
                    {formatQty(l.difference)}
                    {money[l.id] && ` (${money[l.id]})`}
                  </span>
                )}
                {l.adjusted != null && l.adjusted !== l.difference && (
                  <span className="ml-2 text-muted-foreground">applied {formatQty(l.adjusted)}</span>
                )}
              </div>
            )}
            {open ? (
              <LineInput countId={countId} line={l} inputId={`${id}-${l.id}`} onEnter={() => search.current?.focus()} />
            ) : (
              <span className="w-28 text-right tabular-nums">{l.counted == null ? "—" : formatQty(l.counted)}</span>
            )}
          </li>
        ))}
        {shown.length === 0 && !scan && <li className="p-3 text-sm text-muted-foreground">Nothing matches “{query}”.</li>}
      </ul>
    </div>
  )
}

/** Saves on Enter or when leaving the field. Empty + save = clear for a recount. */
function LineInput({ countId, line, inputId, onEnter }: { countId: string; line: CountLine; inputId: string; onEnter: () => void }) {
  const saved = line.counted == null ? "" : String(line.counted)
  const [value, setValue] = useState(saved)
  const [error, setError] = useState<string>()
  const [pending, start] = useTransition()
  const save = () => {
    if (value === saved) return
    start(async () => setError((await countLine(countId, line.id, value)).error))
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        {line.counted != null && !pending && value === saved && <span className="text-xs text-success-foreground">✓ counted</span>}
        <Input
          id={inputId}
          type="number"
          inputMode="decimal"
          min={0}
          step={0.01}
          aria-label={`Counted units of batch ${line.batchNumber}`}
          className="w-28 text-right"
          value={value}
          disabled={pending}
          onChange={(e) => setValue(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return
            e.preventDefault()
            onEnter() // back to the scan box for the next pack; leaving the field saves
          }}
        />
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
