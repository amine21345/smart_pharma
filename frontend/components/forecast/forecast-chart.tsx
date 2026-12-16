"use client"

import { useActionState } from "react"
import { Area, Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts"
import { regenerateForecast } from "@/app/(app)/inventory/actions"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { compactQty } from "@/lib/stock"

const config = {
  sold: { label: "Sold", color: "var(--chart-1)" },
  forecast: { label: "Forecast per day", color: "var(--chart-3)" },
  range: { label: "Likely range", color: "var(--chart-3)" },
} satisfies ChartConfig

const shortDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

/**
 * One point per day: `sold` for past days, `forecast` (average units/day of its horizon step) after `historyEnd`,
 * `range` = its p10–p90 band, shaded (left out of the tooltip: a [low, high] pair reads badly there).
 */
export function ForecastChart({
  data,
}: {
  data: { date: string; sold?: number; forecast?: number; range?: [number, number] }[]
}) {
  return (
    <ChartContainer config={config} className="h-64 w-full">
      <ComposedChart data={data} margin={{ left: 0, right: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={32} tickFormatter={shortDate} />
        <YAxis tickLine={false} axisLine={false} width={40} tickFormatter={compactQty} />
        <ChartTooltip content={<ChartTooltipContent labelFormatter={(d) => shortDate(String(d))} />} />
        <Bar dataKey="sold" fill="var(--color-sold)" radius={2} />
        <Area
          dataKey="range"
          type="stepAfter"
          fill="var(--color-range)"
          fillOpacity={0.15}
          stroke="none"
          tooltipType="none"
          isAnimationActive={false}
        />
        <Line
          dataKey="forecast"
          type="stepAfter"
          stroke="var(--color-forecast)"
          strokeWidth={2}
          strokeDasharray="6 4"
          dot={false}
          connectNulls={false}
        />
      </ComposedChart>
    </ChartContainer>
  )
}

export function RegenerateForecastButton({ medicineId, label }: { medicineId: string; label: string }) {
  const [state, action, pending] = useActionState(regenerateForecast.bind(null, medicineId), undefined)
  return (
    <div className="flex flex-col items-end gap-2">
      <form action={action}>
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {pending ? "Generating…" : label}
        </Button>
      </form>
      {state?.error && (
        <Alert variant="destructive" className="max-w-sm">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
