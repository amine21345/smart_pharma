"use client"

import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts"
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { compactQty } from "@/lib/stock"


const shortDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

/**
 * Units sold per day or week, from GET /sales/summary (it omits empty periods; fill them first if gaps matter).
 * `marks`: period → "worth checking" reasons; those bars turn amber and the tooltip says why.
 */
export function SalesChart({
  data,
  groupBy = "week",
  color = "var(--chart-1)",
  marks,
}: {
  data: { period: string; units: number }[]
  groupBy?: "day" | "week"
  color?: string
  marks?: Record<string, string[]>
}) {
  const config = { units: { label: "Units sold", color } } satisfies ChartConfig
  return (
    <ChartContainer config={config} className="h-64 w-full">
      <BarChart data={data} margin={{ left: 0, right: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="period"
          tickLine={false}
          axisLine={false}
          minTickGap={32}
          tickFormatter={shortDate}
        />
        <YAxis tickLine={false} axisLine={false} width={40} tickFormatter={compactQty} />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(d) => (
                <>
                  {groupBy === "week" ? `Week of ${shortDate(String(d))}` : shortDate(String(d))}
                  {marks?.[String(d)]?.map((reason) => (
                    <p key={reason} className="max-w-72 font-normal text-warning-foreground">
                      {reason}
                    </p>
                  ))}
                </>
              )}
            />
          }
        />
        <Bar dataKey="units" fill="var(--color-units)" radius={[3, 3, 0, 0]} maxBarSize={22}>
          {marks && data.map((d) => <Cell key={d.period} fill={marks[d.period] ? "var(--chart-4)" : "var(--color-units)"} />)}
        </Bar>
      </BarChart>
    </ChartContainer>
  )
}
