import { runNightlyJobs } from "@/app/actions"
import { ActionButton } from "@/components/action-button"
import { StatusBadges } from "@/components/inventory/status-badges"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { getCurrentPharmacy } from "@/lib/auth"
import { type JobRun, getJobRuns } from "@/lib/automation"

const SHOWN = 12 // three nights of 4 jobs, or three "Run now"s
const LABELS: Record<string, string> = {
  refresh_forecasts: "Forecasts",
  detect_anomalies: "Anomaly check",
  live_accuracy: "Live accuracy",
  email_digest: "Email digest",
}

function summary(r: JobRun) {
  if (r.status === "failed") return r.error
  const c = r.counts ?? {}
  if (r.job === "refresh_forecasts") return `${c.refreshed} refreshed, ${c.failed} failed`
  if (r.job === "detect_anomalies") return `${c.created} new to check`
  if (r.job === "live_accuracy") {
    const h = (c.horizons ?? []) as { horizon: number; wape: number | null }[]
    const scored = h.filter((x) => x.wape !== null)
    return scored.length ? scored.map((x) => `${x.horizon} d WAPE ${((x.wape ?? 0) * 100).toFixed(1)} %`).join(" · ") : "no matured forecasts with sales yet"
  }
  if (r.job === "email_digest") return `${c.sent} sent (${c.optedIn} opted in)`
  return null
}

/** Owners only (the API answers 403 to others): what the 02:00 run did, plus "Run now". */
export async function JobRunsCard() {
  const pharmacy = await getCurrentPharmacy()
  if (pharmacy.role !== "owner") return null
  const runs = await getJobRuns()
  const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: pharmacy.timezone })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Nightly jobs</CardTitle>
        <CardDescription>Every night at 02:00 (server time): refresh forecasts, run the anomaly check, score live accuracy.</CardDescription>
        <CardAction>
          <ActionButton action={runNightlyJobs} label="Run now" pendingLabel="Running…" />
        </CardAction>
      </CardHeader>
      <CardContent>
        {runs.length ? (
          <ul className="-my-2 divide-y text-sm">
            {runs.slice(0, SHOWN).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-2">
                <StatusBadges statuses={r.status === "ok" ? [] : [{ label: "Failed", tone: "red" }]} />
                <span className="font-medium">{LABELS[r.job] ?? r.job}</span>
                <span className="ml-auto text-xs tabular-nums text-muted-foreground">{dateTime.format(new Date(r.startedAt))}</span>
                <span className="w-full text-xs text-muted-foreground">{summary(r)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No runs yet. The first one happens tonight, or now with Run now.</p>
        )}
      </CardContent>
    </Card>
  )
}
