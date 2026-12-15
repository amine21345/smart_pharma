"use client"

import { Bell } from "lucide-react"
import Link from "next/link"
import { useState, useTransition } from "react"
import { markAlertsSeen } from "@/app/actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import type { CriticalAlert } from "@/lib/automation" // type only: erased, so server-only isn't pulled in

function describe(a: CriticalAlert) {
  switch (a.type) {
    case "out_of_stock":
      return "Out of stock"
    case "expired":
      return `Expired batch ${a.batchNumber} · ${a.quantity} units`
    case "recalled":
      return `Recalled batch ${a.batchNumber}: write off or return`
    case "stockout_soon":
      return `Runs out in ${a.days} day${a.days === 1 ? "" : "s"}; an order takes ${a.leadTimeDays}`
    case "late_order":
      return `On a late order${a.supplierName ? ` from ${a.supplierName}` : ""}, expected ${a.expectedDate}`
    default:
      return a.type.replaceAll("_", " ")
  }
}

/** Header bell: count of critical alerts that appeared since this member last opened it. Opening marks them seen. */
export function AlertsBellDialog({ unread, alerts }: { unread: number; alerts: CriticalAlert[] }) {
  // What was new when the dialog opened; the refresh after marking seen clears `unread` underneath.
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [, startTransition] = useTransition()

  const onOpenChange = (open: boolean) => {
    if (!open) return
    setFresh(new Set(alerts.filter((a) => a.unread).map((a) => a.key)))
    if (unread) startTransition(() => markAlertsSeen(alerts.map((a) => a.key)))
  }

  return (
    <Dialog onOpenChange={onOpenChange}>
      <DialogTrigger
        render={<Button variant="ghost" size="icon-sm" className="relative" />}
        aria-label={unread ? `${unread} new critical alert${unread === 1 ? "" : "s"}` : "Critical alerts"}
      >
        <Bell />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white tabular-nums">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Critical alerts</DialogTitle>
          <DialogDescription>{alerts.length ? `${alerts.length} need action now.` : "Nothing critical right now."}</DialogDescription>
        </DialogHeader>
        {alerts.length > 0 && (
          <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto text-sm">
            {alerts.map((a) => (
              <li key={a.key} className="flex flex-wrap items-center gap-x-2">
                {fresh.has(a.key) && <Badge variant="destructive">New</Badge>}
                <Link href={`/inventory/${a.medicineId}`} className="font-medium underline-offset-4 hover:underline">
                  {a.medicineName}
                </Link>
                <span className="text-muted-foreground">{describe(a)}</span>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
