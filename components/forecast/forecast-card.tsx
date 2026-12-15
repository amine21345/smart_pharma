import { ForecastChart, RegenerateForecastButton } from "@/components/forecast/forecast-chart"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ApiError } from "@/lib/api"
import { type Forecast, type ForecastResult, getForecast } from "@/lib/forecast"
import { salesSummary } from "@/lib/sales"
import { addDays, formatQty } from "@/lib/stock"

const PAST_DAYS = 90
const longDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })

/** Saved forecast + the last 90 days of sales. `now` is today's date (YYYY-MM-DD, UTC). */
export async function ForecastCard({ medicineId, now }: { medicineId: string; now: string }) {
  let result: ForecastResult, sold: { period: string; units: number }[]
  try {
    ;[result, sold] = await Promise.all([getForecast(medicineId), salesSummary(medicineId, "day", addDays(now, -PAST_DAYS))])
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return (
      <ForecastShell medicineId={medicineId} label="Generate forecast">
        <p className="text-sm text-muted-foreground">Forecasts are unavailable right now.</p>
      </ForecastShell>
    )
  }
  const { forecast } = result

  return (
    <ForecastShell
      medicineId={medicineId}
      label={forecast ? "Regenerate" : "Generate forecast"}
      description={forecast && <Generated forecast={forecast} />}
    >
      {result.stale && (
        <Alert>
          <AlertDescription>The forecast service is unavailable. Showing the last saved forecast.</AlertDescription>
        </Alert>
      )}
      {forecast ? (
        <>
          <dl className="flex flex-wrap gap-8">
            {forecast.horizons.map((h) => (
              <div key={h.horizon}>
                <dt className="text-sm text-muted-foreground">Next {h.horizon} days</dt>
                <dd className="text-xl font-semibold tabular-nums">≈ {formatQty(Math.round(h.units))} units</dd>
                {h.low !== null && h.high !== null && (
                  <dd className="text-sm text-muted-foreground tabular-nums">
                    likely {formatQty(Math.round(h.low))}–{formatQty(Math.round(h.high))}
                  </dd>
                )}
              </div>
            ))}
          </dl>
          {forecast.horizons.some((h) => h.drivers.length > 0) && <WhyThisForecast forecast={forecast} />}
          {forecast.horizons.some((h) => h.method === "baseline") && (
            <p className="text-sm text-muted-foreground">
              Less than 15 months of sales history, so this uses the average of the last 7 days instead of the model.
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No forecast yet. Generate one from this medicine’s sales history.</p>
      )}
      {(forecast || sold.length > 0) && <ForecastChart data={chartData(sold, forecast, now)} />}
    </ForecastShell>
  )
}

function ForecastShell({
  medicineId,
  label,
  description,
  children,
}: {
  medicineId: string
  label: string
  description?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Demand forecast</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        <CardAction>
          <RegenerateForecastButton medicineId={medicineId} label={label} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  )
}

function WhyThisForecast({ forecast }: { forecast: Forecast }) {
  return (
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Why this forecast?</summary>
      <p className="mt-2 text-muted-foreground">
        What moved each forecast most, compared with an average day in the training data. The likely range is where about 8 in 10
        real outcomes fell when the model was tested.
      </p>
      <dl className="mt-3 grid gap-4 sm:grid-cols-3">
        {forecast.horizons
          .filter((h) => h.drivers.length > 0)
          .map((h) => (
            <div key={h.horizon}>
              <dt className="text-muted-foreground">Next {h.horizon} days</dt>
              {h.drivers.map((d) => (
                <dd key={d.label} className="flex justify-between gap-2">
                  <span>{d.label}</span>
                  <span className="tabular-nums">
                    {d.units >= 0 ? "+" : "−"}
                    {formatQty(Math.abs(Math.round(d.units)))}
                  </span>
                </dd>
              ))}
            </div>
          ))}
      </dl>
    </details>
  )
}

function Generated({ forecast }: { forecast: Forecast }) {
  const model = forecast.horizons.every((h) => h.method === "baseline") ? (
    <Badge variant="outline">7-day average</Badge>
  ) : (
    <Badge variant="outline">model {forecast.modelVersion}</Badge>
  )
  return (
    <span className="flex flex-wrap items-center gap-2">
      Generated {timeAgo(forecast.generatedAt)} from sales through {longDate(forecast.historyEnd)} {model}
    </span>
  )
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" })
function timeAgo(iso: string) {
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60_000)
  if (minutes > -60) return relative.format(minutes, "minute")
  if (minutes > -60 * 24) return relative.format(Math.round(minutes / 60), "hour")
  return relative.format(Math.round(minutes / (60 * 24)), "day")
}

/**
 * Past 90 days (missing days = 0 sold, today excluded since it's incomplete), then the 30 days after
 * `historyEnd`. The ML service returns totals per horizon, so each step shows its average per day:
 * days 1–7 = units7/7, days 8–14 = (units14 − units7)/7, days 15–30 = (units30 − units14)/16.
 */
function chartData(sold: { period: string; units: number }[], forecast: Forecast | null, now: string) {
  const days = new Map<string, { date: string; sold?: number; forecast?: number; range?: [number, number] }>()
  const soldOn = new Map(sold.map((s) => [s.period, s.units]))
  for (let i = PAST_DAYS; i >= 1; i--) {
    const date = addDays(now, -i)
    days.set(date, { date, sold: soldOn.get(date) ?? 0 })
  }
  if (forecast) {
    const hasRange = forecast.horizons.every((h) => h.low !== null && h.high !== null)
    let prevUnits = 0, prevLow = 0, prevHigh = 0, prevH = 0
    for (const { horizon, units, low, high } of [...forecast.horizons].sort((a, b) => a.horizon - b.horizon)) {
      // separate models per horizon: a step can dip below 0
      const step = (total: number, prev: number) => Math.round(Math.max(0, (total - prev) / (horizon - prevH)) * 100) / 100
      const perDay = step(units, prevUnits)
      const range: [number, number] | undefined = hasRange ? [step(low!, prevLow), step(high!, prevHigh)] : undefined
      for (let d = prevH + 1; d <= horizon; d++) {
        const date = addDays(forecast.historyEnd, d)
        days.set(date, { ...days.get(date), date, forecast: perDay, range })
      }
      ;[prevUnits, prevLow, prevHigh, prevH] = [units, low ?? 0, high ?? 0, horizon]
    }
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
}
