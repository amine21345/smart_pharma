// Supplier delivery file → rows to prefill the Receive dialog of a sent purchase order.
// Pure (no imports) so `node --test lib/gs1.test.mjs` runs it as is.

export type DeliveryRow = { gtin: string; name: string; batch: string; expiry: string; quantity: string; unitCost: string }

// Header names suppliers use, lower-cased with spaces/underscores removed.
const COLUMNS: Record<keyof DeliveryRow, string[]> = {
  gtin: ["gtin", "barcode", "ean", "cip", "code"],
  name: ["name", "product", "description", "medicine", "designation"],
  batch: ["batch", "batchnumber", "lot", "lotnumber"],
  expiry: ["expiry", "expirydate", "exp", "expiration", "bestbefore"],
  quantity: ["quantity", "qty", "units", "quantité", "quantite"],
  unitCost: ["unitcost", "cost", "price", "unitprice"],
}

/** RFC 4180 fields; `,` or `;` (European spreadsheet exports), whichever the header uses more. */
function rows(text: string): string[][] {
  const firstLine = text.slice(0, text.indexOf("\n") === -1 ? undefined : text.indexOf("\n"))
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ","
  const out: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '"' && text[i + 1] === '"') {
      field += '"'
      i++
    } else if (c === '"') quoted = !quoted
    else if (quoted) field += c
    else if (c === sep) {
      row.push(field)
      field = ""
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++
      row.push(field)
      out.push(row)
      row = []
      field = ""
    } else field += c
  }
  if (field || row.length) {
    row.push(field)
    out.push(row)
  }
  return out.filter((r) => r.some((f) => f.trim()))
}

/** YYYY-MM-DD, DD/MM/YYYY or DD.MM.YYYY (European suppliers) → YYYY-MM-DD; anything else is left for the person to fix. */
function isoDate(s: string) {
  const eu = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/)
  return eu ? `${eu[3]}-${eu[2].padStart(2, "0")}-${eu[1].padStart(2, "0")}` : s
}

/** Throws with a readable message when the file has no usable header. */
export function parseDeliveryCsv(text: string): DeliveryRow[] {
  const [header, ...body] = rows(text.replace(/^﻿/, ""))
  if (!header) throw new Error("The file is empty.")
  const keys = header.map((h) => h.trim().toLowerCase().replace(/[\s_-]/g, ""))
  const col = Object.fromEntries(
    Object.entries(COLUMNS).map(([k, names]) => [k, keys.findIndex((h) => names.includes(h))])
  ) as Record<keyof DeliveryRow, number>
  if (col.gtin < 0 && col.name < 0) throw new Error("The first line needs a GTIN (or barcode) column or a name column.")
  const get = (r: string[], k: keyof DeliveryRow) => (col[k] < 0 ? "" : (r[col[k]] ?? "").trim())
  return body.map((r) => ({
    gtin: get(r, "gtin").replace(/\D/g, ""),
    name: get(r, "name"),
    batch: get(r, "batch"),
    expiry: isoDate(get(r, "expiry")),
    quantity: get(r, "quantity").replace(",", "."),
    unitCost: get(r, "unitCost").replace(",", "."),
  }))
}
