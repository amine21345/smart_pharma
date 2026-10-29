"use client"

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { compactQty } from "@/lib/stock"


const shortDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

/** Units sold per day or week, from GET /sales/summary (it omits empty periods; fill them first if gaps matter). */
export function SalesChart({
  data,
  groupBy = "week",
  color = "var(--chart-1)",
}: {
  data: { period: string; units: number }[]
  groupBy?: "day" | "week"
  color?: string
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
            <ChartTooltipContent labelFormatter={(d) => (groupBy === "week" ? `Week of ${shortDate(String(d))}` : shortDate(String(d)))} />
          }
        />
        <Bar dataKey="units" fill="var(--color-units)" radius={3} />
      </BarChart>
    </ChartContainer>
  )
}
