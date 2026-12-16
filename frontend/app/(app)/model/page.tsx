import type { Metadata } from "next"
import { Suspense } from "react"
import { Target } from "lucide-react"
import { StatCard } from "@/components/dashboard/stat-card"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { type OfflineHorizon, getModel } from "@/lib/model"
import { formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Model · SmartPharma" }

const BASELINES = { ma7: "Last 7 days’ average", last_year: "Same period last year" } as const
const TARGET_COVERAGE = 0.8
const pct = (n: number | null) => (n === null ? "—" : `${(n * 100).toFixed(1)} %`)
const longDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })

export default function ModelPage() {
  return (
    <div className="flex flex-col gap-6 py-6">
      <PageHeader title="Forecasting model" description="How accurate the demand forecasts are, measured against two simple baselines." />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <ModelInsights />
      </Suspense>
    </div>
  )
}

async function ModelInsights() {
  const { offline, live } = await getModel()
  return (
    <>
      {offline ? (
        <Offline version={offline.version} horizons={offline.horizons} />
      ) : (
        <Alert>
          <AlertDescription>The forecasting service is unavailable, so the offline test results can’t be shown.</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Live accuracy in this pharmacy</CardTitle>
          <CardDescription>
            Saved forecasts whose window ended in the last {live.days} days, compared with what was really sold. Kept apart from the
            offline test above.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {live.horizons.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No forecast has reached the end of its window yet. Come back once forecasts are at least 7 days old.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Horizon</TableHead>
                  <TableHead className="text-right">Forecasts</TableHead>
                  <TableHead className="text-right">Medicines</TableHead>
                  <TableHead className="text-right">Error (WAPE)</TableHead>
                  <TableHead className="text-right">Inside likely range</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {live.horizons.map((h) => (
                  <TableRow key={h.horizon}>
                    <TableCell>{h.horizon} days</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQty(h.forecasts)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQty(h.medicines)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {h.wape === null ? <span className="text-muted-foreground">no sales in these windows</span> : pct(h.wape)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{pct(h.coverage)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Limits of the training data</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>One pharmacy, January 2014 to October 2019 (Kaggle “Pharma Sales Data”).</li>
            <li>Daily totals for 8 drug categories (ATC codes), not individual medicines, so per-medicine accuracy here may differ.</li>
            <li>No stock levels, so days when a product was out of stock look like days without demand.</li>
            <li>Medicines with less than about 15 months of sales use the 7-day average instead of the model.</li>
          </ul>
        </CardContent>
      </Card>
    </>
  )
}

function Offline({ version, horizons }: { version: string; horizons: OfflineHorizon[] }) {
  const sorted = [...horizons].sort((a, b) => a.horizon - b.horizon)
  return (
    <>
    <div className="grid gap-4 sm:grid-cols-3">
      {sorted.map((h) => {
        const model = h.test[h.model].wape
        const gain = (h.test[h.best_baseline].wape - model) / h.test[h.best_baseline].wape
        return (
          <StatCard
            key={h.horizon}
            icon={Target}
            label={`${h.horizon}-day forecast error`}
            value={pct(model)}
            note={`${pct(Math.abs(gain))} ${gain >= 0 ? "better" : "worse"} than “${BASELINES[h.best_baseline].toLowerCase()}” (WAPE, 2019)`}
          />
        )
      })}
    </div>
    <Card>
      <CardHeader>
        <CardTitle>Offline test</CardTitle>
        <CardDescription>
          Model {version}, trained on sales through {longDate(sorted[0].trained_through)}. Error = WAPE: total units off ÷ total units
          sold, averaged over the categories (lower is better). Test = 2019, never seen while choosing the model.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Horizon</TableHead>
              <TableHead className="text-right">Model</TableHead>
              <TableHead className="text-right">{BASELINES.ma7}</TableHead>
              <TableHead className="text-right">{BASELINES.last_year}</TableHead>
              <TableHead className="text-right">Beats the best baseline by</TableHead>
              <TableHead className="text-right">Validation (2018 H2)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((h) => {
              const model = h.test[h.model].wape
              const baseline = h.test[h.best_baseline].wape
              return (
                <TableRow key={h.horizon}>
                  <TableCell>{h.horizon} days</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {pct(model)}
                    <Mae score={h.test[h.model].mae} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {pct(h.test.ma7.wape)}
                    <Mae score={h.test.ma7.mae} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {pct(h.test.last_year.wape)}
                    <Mae score={h.test.last_year.mae} />
                  </TableCell>
                  {/* relative: (baseline − model) / baseline, against the baseline chosen on validation */}
                  <TableCell className="text-right tabular-nums">{pct((baseline - model) / baseline)}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{pct(h.validation[h.model].wape)}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>

        <section className="flex flex-col gap-2">
          <h2 className="font-medium">Likely range</h2>
          <p className="text-sm text-muted-foreground">
            Each forecast comes with a range meant to hold about {pct(TARGET_COVERAGE)} of real outcomes. Share of 2019 outcomes
            that actually fell inside it:
          </p>
          <ul className="text-sm">
            {sorted.map((h) =>
              h.interval ? (
                <li key={h.horizon}>
                  {h.horizon} days: <span className="tabular-nums">{pct(h.interval.model.test_coverage)}</span>
                  {h.interval.model.test_coverage < TARGET_COVERAGE - 0.05 && (
                    <span className="text-muted-foreground"> (too narrow: real outcomes fall outside more often than claimed)</span>
                  )}
                </li>
              ) : null,
            )}
          </ul>
        </section>

        <WeakSpots horizons={sorted} />
      </CardContent>
    </Card>
    </>
  )
}

const Mae = ({ score }: { score: number | null }) =>
  score === null ? null : <span className="block text-xs text-muted-foreground">± {formatQty(Math.round(score))} units</span>

/** Categories where the best baseline did better than the model on 2019. */
function WeakSpots({ horizons }: { horizons: OfflineHorizon[] }) {
  const spots = horizons
    .map((h) => ({
      h,
      categories: Object.entries(h.test_wape_by_category)
        .filter(([, w]) => w[h.best_baseline] < w[h.model])
        .map(([c]) => c),
    }))
    .filter((s) => s.categories.length > 0)
  if (!spots.length) return null
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-medium">Known weak spots</h2>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {spots.map(({ h, categories }) => (
          <li key={h.horizon}>
            At {h.horizon} days, “{BASELINES[h.best_baseline].toLowerCase()}” beat the model for {categories.join(", ")}.
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        These are mostly high-volume, seasonal categories (anti-inflammatories, paracetamol, respiratory and allergy medicines).
        One model is shared by all categories, so it follows a single category’s own swings less closely than a baseline built
        only from that category.
      </p>
    </section>
  )
}
