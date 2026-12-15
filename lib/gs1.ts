// GS1 element strings, as printed in the DataMatrix on medicine packs: AI 01 GTIN, 10 batch, 17 expiry.
// Pure (no imports) so `node --test lib/gs1.test.mjs` runs it as is.

export type Gs1 = { gtin?: string; batch?: string; expiry?: string; serial?: string } // expiry = YYYY-MM-DD

export const GS = "\x1d" // FNC1 as scanners send it

// Data length of each AI we may meet (0 = variable, ends at GS or end of data).
// ponytail: the AIs found on medicine packs; an unknown AI stops parsing (what was read so far is kept).
const AIS: Record<string, number> = {
  "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2,
  "10": 0, "21": 0, "22": 0, "30": 0, "37": 0, "90": 0, "91": 0, "92": 0, "93": 0, "94": 0, "95": 0, "96": 0, "97": 0, "98": 0, "99": 0,
  "240": 0, "241": 0, "242": 0, "250": 0, "251": 0, "400": 0, "710": 0, "711": 0, "712": 0, "713": 0, "714": 0, "715": 0,
  "7003": 10,
}

/** YYMMDD → YYYY-MM-DD; DD = 00 means the last day of the month. ponytail: 20YY, fine until 2099. */
function expiry(d: string): string | undefined {
  if (!/^\d{6}$/.test(d)) return undefined
  const y = 2000 + Number(d.slice(0, 2))
  const m = Number(d.slice(2, 4))
  let day = Number(d.slice(4, 6))
  if (m < 1 || m > 12) return undefined
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  if (day === 0) day = last
  if (day > last) return undefined
  return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

/**
 * Reads a scan: raw with GS separators, with a symbology prefix ("]d2", "]C1", "]Q3"), or the
 * human-readable "(01)…(17)…(10)…". Returns null for anything else (a plain EAN-13 barcode).
 */
export function parseGs1(raw: string): Gs1 | null {
  let s = raw.trim()
  const prefixed = /^\][dCQe]\d/.test(s)
  if (prefixed) s = s.slice(3)
  const fields: [string, string][] = []

  if (s.startsWith("(")) {
    for (const [, ai, data] of s.matchAll(/\((\d{2,4})\)([^(]*)/g)) fields.push([ai, data.replaceAll(GS, "").trim()])
  } else {
    if (!prefixed && !s.includes(GS) && !/^01\d{14}./.test(s)) return null
    let i = 0
    while (i < s.length) {
      if (s[i] === GS) {
        i++
        continue
      }
      const ai = [2, 3, 4].map((n) => s.slice(i, i + n)).find((k) => k in AIS)
      if (!ai) break
      i += ai.length
      const len = AIS[ai]
      const end = len ? i + len : s.indexOf(GS, i) === -1 ? s.length : s.indexOf(GS, i)
      fields.push([ai, s.slice(i, end)])
      i = end
    }
  }

  const out: Gs1 = {}
  for (const [ai, data] of fields) {
    if (ai === "01" && /^\d{14}$/.test(data)) out.gtin = data
    else if (ai === "10" && data) out.batch = data
    else if (ai === "17") out.expiry = expiry(data)
    else if (ai === "21" && data) out.serial = data
  }
  if (!out.expiry) delete out.expiry
  return out.gtin || out.batch ? out : null
}

/** GTIN-14 from a DataMatrix and an EAN-13 / UPC on file are the same product once zero-padded. */
export function sameGtin(a: string | null | undefined, b: string | null | undefined) {
  return !!a && !!b && /^\d+$/.test(a) && /^\d+$/.test(b) && a.padStart(14, "0") === b.padStart(14, "0")
}

/** The product code in a scan: the GTIN of a DataMatrix, or the plain barcode itself. */
export const scanGtin = (raw: string) => parseGs1(raw)?.gtin ?? raw.trim()
