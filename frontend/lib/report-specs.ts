// Report definitions shared by the /reports page (table) and its CSV export, so both show the same
// columns. Pure data: safe on server and client. Backend: GET /pharmacies/:id/reports/<path>.

export type Kind = "text" | "qty" | "money" | "percent" | "days" | "date"
export type Column = { key: string; label: string; kind: Kind; total?: boolean }
export type Row = Record<string, string | number | null>

export type ReportSpec = {
  title: string
  path: string
  description: string
  params: ("range" | "date" | "days")[]
  groups?: Record<string, string> // `by` values for the backend, with their labels
  owner?: boolean // owner only
  columns: Column[]
}

const label = (l: string): Column => ({ key: "label", label: l, kind: "text" })

export const REPORTS = {
  sales: {
    title: "Sales",
    path: "sales",
    description:
      "Paid amounts after discounts, tax included. Returns count on the day they were made. Imported history counts units only when it had no prices.",
    params: ["range"],
    groups: { day: "Day", week: "Week", month: "Month", medicine: "Medicine", user: "Cashier", payment: "Payment method" },
    columns: [
      label("Group"),
      { key: "sales", label: "Sales", kind: "qty", total: true },
      { key: "units", label: "Units", kind: "qty", total: true },
      { key: "revenue", label: "Revenue", kind: "money", total: true },
      { key: "tax", label: "Tax", kind: "money", total: true },
      { key: "discounts", label: "Discounts", kind: "money", total: true },
      { key: "refunds", label: "Refunds", kind: "money", total: true },
      { key: "net", label: "Net", kind: "money", total: true },
    ],
  },
  margin: {
    title: "Gross margin",
    path: "margin",
    description:
      "Ex tax, net of returns: revenue minus the cost of the batches actually sold. Lines from batches without a cost (or imported history) are shown apart, not guessed.",
    params: ["range"],
    columns: [
      { key: "name", label: "Medicine", kind: "text" },
      { key: "units", label: "Units", kind: "qty", total: true },
      { key: "revenue", label: "Revenue ex tax", kind: "money", total: true },
      { key: "cost", label: "Cost", kind: "money", total: true },
      { key: "margin", label: "Margin", kind: "money", total: true },
      { key: "marginPercent", label: "Margin %", kind: "percent" },
      { key: "uncostedRevenue", label: "Revenue without cost", kind: "money", total: true },
    ],
  },
  stock: {
    title: "Stock value",
    path: "stock-value",
    description:
      "Stock at the end of the chosen day, at batch unit cost. Unusable = expired before that day or recalled by then.",
    params: ["date"],
    columns: [
      { key: "name", label: "Medicine", kind: "text" },
      { key: "units", label: "Units", kind: "qty", total: true },
      { key: "value", label: "Value", kind: "money", total: true },
      { key: "unusableUnits", label: "Unusable units", kind: "qty", total: true },
      { key: "unusableValue", label: "Unusable value", kind: "money", total: true },
      { key: "uncostedUnits", label: "Units without cost", kind: "qty", total: true },
    ],
  },
  losses: {
    title: "Losses",
    path: "losses",
    description:
      "Write-offs, expiries, count differences and unsellable customer returns, at batch unit cost. Gains (found in a count) are listed apart.",
    params: ["range"],
    groups: { category: "Reason", medicine: "Medicine" },
    columns: [
      label("Group"),
      { key: "lostUnits", label: "Units lost", kind: "qty", total: true },
      { key: "lostValue", label: "Value lost", kind: "money", total: true },
      { key: "gainedUnits", label: "Units found", kind: "qty", total: true },
      { key: "gainedValue", label: "Value found", kind: "money", total: true },
      { key: "uncostedUnits", label: "Units without cost", kind: "qty", total: true },
    ],
  },
  slow: {
    title: "Slow movers",
    path: "slow-movers",
    description: "Medicines with usable stock and no sale in the chosen number of days: the money tied up on the shelf.",
    params: ["days"],
    columns: [
      { key: "name", label: "Medicine", kind: "text" },
      { key: "units", label: "Units", kind: "qty", total: true },
      { key: "value", label: "Value", kind: "money", total: true },
      { key: "lastSold", label: "Last sold", kind: "date" },
      { key: "daysSince", label: "Days since", kind: "days" },
    ],
  },
  purchases: {
    title: "Purchases",
    path: "purchases",
    description: "Orders received in the period, per supplier: spend at the ordered unit cost and the time from sent to received.",
    params: ["range"],
    columns: [
      label("Supplier"),
      { key: "orders", label: "Orders", kind: "qty", total: true },
      { key: "units", label: "Units", kind: "qty", total: true },
      { key: "spend", label: "Spend", kind: "money", total: true },
      { key: "uncostedLines", label: "Lines without cost", kind: "qty", total: true },
      { key: "avgDeliveryDays", label: "Avg delivery", kind: "days" },
    ],
  },
  users: {
    title: "People",
    path: "users",
    description: "What each person did in the period. Voids and adjustments come from the audit trail and stock movements.",
    params: ["range"],
    owner: true,
    columns: [
      { key: "name", label: "Person", kind: "text" },
      { key: "role", label: "Role", kind: "text" },
      { key: "sales", label: "Sales", kind: "qty", total: true },
      { key: "revenue", label: "Revenue", kind: "money", total: true },
      { key: "discounts", label: "Discounts given", kind: "money", total: true },
      { key: "returns", label: "Returns", kind: "qty", total: true },
      { key: "refunds", label: "Refunded", kind: "money", total: true },
      { key: "voids", label: "Voids", kind: "qty", total: true },
      { key: "adjustments", label: "Stock changes", kind: "qty", total: true },
    ],
  },
} satisfies Record<string, ReportSpec>

export type ReportName = keyof typeof REPORTS

/** Whether the report takes this parameter (`params` keeps literal types per report, so widen first). */
export const takes = (name: ReportName, param: ReportSpec["params"][number]) =>
  (REPORTS[name].params as readonly string[]).includes(param)

/** Labels of loss reasons (category keys from the backend). */
export const LOSS_REASONS: Record<string, string> = {
  expired: "Expired",
  damaged: "Damaged / broken",
  recalled: "Recalled",
  lost: "Lost / stolen",
  count: "Stock count",
  other: "Other",
  uncategorized: "Adjustment (no reason)",
  unsellable_return: "Customer return, not resellable",
}

export function totals(columns: Column[], rows: Row[]): Row {
  return Object.fromEntries(
    columns.filter((c) => c.total).map((c) => [c.key, Math.round(rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0) * 1000) / 1000]),
  )
}

/** RFC 4180 CSV: raw numbers (no currency), a totals line last. */
export function toCsv(columns: Column[], rows: Row[]): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? "" : String(v)
    // Text typed by users (medicine names) must not run as a spreadsheet formula when opened.
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const sum = totals(columns, rows)
  const lines = [columns.map((c) => cell(c.label)), ...rows.map((r) => columns.map((c) => cell(r[c.key])))]
  if (rows.length && Object.keys(sum).length) lines.push(columns.map((c, i) => cell(i === 0 ? "Total" : sum[c.key])))
  return lines.map((l) => l.join(",")).join("\r\n") + "\r\n"
}
