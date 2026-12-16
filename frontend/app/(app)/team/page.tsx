import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { Suspense } from "react"
import { PageHeader } from "@/components/page-header"
import { AddMemberDialog, ChangeRoleDialog, RemoveMemberDialog } from "@/components/team/member-dialogs"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api } from "@/lib/api"
import { getCurrentPharmacy, getMe } from "@/lib/auth"
import { pharmacyPath } from "@/lib/inventory"
import { fetchReport, readParams } from "@/lib/reports"
import { formatMoney, formatQty } from "@/lib/stock"

export const metadata: Metadata = { title: "Team · SmartPharma" }

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("")

type Member ={ userId: string; email: string; fullName: string; role: "owner" | "pharmacist" | "staff"; since: string }

export default function TeamPage() {
  return (
    <div className="flex flex-col gap-6 py-6">
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <Team />
      </Suspense>
    </div>
  )
}

async function Team() {
  const pharmacy = await getCurrentPharmacy()
  if (pharmacy.role !== "owner") redirect("/") // the backend refuses too
  const params = readParams({}, pharmacy.timezone) // this month
  const [members, activity, { user }] = await Promise.all([
    api<Member[]>(`${await pharmacyPath()}/members`),
    fetchReport("users", params),
    getMe(),
  ])
  const byUser = new Map(activity.map((a) => [a.userId, a]))
  const money = (n: unknown) => formatMoney(Number(n ?? 0), pharmacy.currency)

  return (
    <>
      <PageHeader
        title="Team"
        description={
          <>
            Who can work in {pharmacy.name}. Activity is for this month; see{" "}
            <Link href="/reports?r=users" className="underline underline-offset-4 hover:text-foreground">
              Reports → People
            </Link>{" "}
            for other periods. Every change here is in the{" "}
            <Link href="/audit" className="underline underline-offset-4 hover:text-foreground">
              audit trail
            </Link>
            .
          </>
        }
        actions={<AddMemberDialog />}
      />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Role</TableHead>
            <TableHead className="text-right">Sales</TableHead>
            <TableHead className="text-right">Revenue</TableHead>
            <TableHead className="text-right">Discounts</TableHead>
            <TableHead className="text-right">Returns</TableHead>
            <TableHead className="text-right">Stock changes</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((m) => {
            const a = byUser.get(m.userId)
            return (
              <TableRow key={m.userId}>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden
                      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
                    >
                      {initials(m.fullName)}
                    </span>
                    <div>
                      <p className="font-medium">
                        {m.fullName}
                        {m.userId === user.id && <span className="font-normal text-muted-foreground"> (you)</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">{m.email}</p>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={m.role === "owner" ? "secondary" : "neutral"} className="capitalize">
                    {m.role}
                  </Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(Number(a?.sales ?? 0))}</TableCell>
                <TableCell className="text-right tabular-nums">{money(a?.revenue)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(a?.discounts)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatQty(Number(a?.returns ?? 0))}</TableCell>
                <TableCell className="text-right tabular-nums">
                  <Link href={`/audit?userId=${m.userId}`} className="underline-offset-4 hover:underline">
                    {formatQty(Number(a?.adjustments ?? 0))}
                  </Link>
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-2">
                    <ChangeRoleDialog member={m} />
                    <RemoveMemberDialog member={m} />
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </>
  )
}
