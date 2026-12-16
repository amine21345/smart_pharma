import { ApiError } from "@/lib/api"
import { getCurrentPharmacy } from "@/lib/auth"
import { REPORTS, type ReportName, takes, toCsv } from "@/lib/report-specs"
import { fetchReport, readParams } from "@/lib/reports"

/** GET /reports/export?r=sales&from=…&to=…&by=… → CSV download. The backend checks the role again. */
export async function GET(request: Request) {
  const sp = Object.fromEntries(new URL(request.url).searchParams)
  const name = sp.r as ReportName
  if (!(name in REPORTS)) return new Response("Unknown report", { status: 404 })
  const pharmacy = await getCurrentPharmacy()
  const params = readParams(sp, pharmacy.timezone)
  try {
    const rows = await fetchReport(name, params)
    const period = takes(name, "range") ? `${params.from}_${params.to}` : takes(name, "date") ? params.date : `${params.days}d`
    return new Response(toCsv(REPORTS[name].columns, rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}${params.by ? `-by-${params.by}` : ""}-${period}.csv"`,
      },
    })
  } catch (err) {
    if (err instanceof ApiError) return new Response(err.message, { status: err.status })
    throw err
  }
}
