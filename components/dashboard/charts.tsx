"use client"

import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts"
import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import type { DailyMovement, TopSeller } from "@/lib/dashboard"
import { compactQty } from "@/lib/stock"

const shortDate = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

const topConfig = { units: { label: "Units sold", color: "var(--chart-1)" } } satisfies ChartConfig

export function TopSellersChart({ data }: { data: TopSeller[] }) {
  return (
    <ChartContainer config={topConfig} className="h-72 w-full">
      <BarChart data={data} layout="vertical" margin={{ left: 16, right: 8 }}>
        <CartesianGrid horizontal={false} />
        <XAxis type="number" tickLine={false} axisLine={false} />
        <YAxis
          type="category"
          dataKey="name"
          tickLine={false}
          axisLine={false}
          width={130}
          tick={{ width: 1000 }} // never wrap; tickFormatter already keeps labels short
          tickFormatter={(n: string) => (n.length > 15 ? `${n.slice(0, 14)}…` : n)}
        />
        <ChartTooltip content={<ChartTooltipContent />} />
        <Bar dataKey="units" radius={4}>
          {data.map((d, i) => (
            <Cell key={d.medicineId} fill={`var(--chart-${(i % 5) + 1})`} />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  )
}

const moveConfig = {
  in: { label: "In (received, returned)", color: "var(--chart-1)" },
  out: { label: "Out (sold, adjusted, expired)", color: "var(--chart-5)" },
} satisfies ChartConfig

/** Stock movements per day. Imported sales history never touches stock, so it doesn't show here. */
export function MovementsChart({ data }: { data: DailyMovement[] }) {
  return (
    <ChartContainer config={moveConfig} className="h-64 w-full">
      <BarChart data={data} margin={{ left: 0, right: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={32} tickFormatter={shortDate} />
        <YAxis tickLine={false} axisLine={false} width={40} tickFormatter={compactQty} />
        <ChartTooltip content={<ChartTooltipContent labelFormatter={(d) => shortDate(String(d))} />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="in" fill="var(--color-in)" radius={2} />
        <Bar dataKey="out" fill="var(--color-out)" radius={2} />
      </BarChart>
    </ChartContainer>
  )
}
