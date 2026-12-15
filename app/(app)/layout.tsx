import { Pill } from "lucide-react"
import Link from "next/link"
import { Suspense } from "react"
import { logout } from "@/app/actions"
import { AlertsBell } from "@/components/alerts-bell"
import { PharmacySwitcher } from "@/components/pharmacy-switcher"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { getCurrentPharmacy, getMe } from "@/lib/auth"

// Every page in (app)/ requires a session. The header reads it behind <Suspense>, so the shell
// renders instantly and the page itself (children) isn't held up by this request.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col">
      <header className="border-b bg-card print:hidden">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-4 px-4">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Pill className="size-4" />
            </span>
            SmartPharma
          </Link>
          <nav className="flex gap-4 text-sm text-muted-foreground">
            <Link href="/" className="hover:text-foreground">
              Dashboard
            </Link>
            <Link href="/inventory" className="hover:text-foreground">
              Inventory
            </Link>
            <Link href="/pos" className="hover:text-foreground">
              POS
            </Link>
            <Link href="/sales" className="hover:text-foreground">
              Sales
            </Link>
            <Link href="/replenishment" className="hover:text-foreground">
              Replenishment
            </Link>
            <Link href="/purchase-orders" className="hover:text-foreground">
              Orders
            </Link>
            <Link href="/model" className="hover:text-foreground">
              Model
            </Link>
            <Suspense fallback={null}>
              <RoleLinks />
            </Suspense>
          </nav>
          <Suspense fallback={<Skeleton className="ml-auto h-8 w-64" />}>
            <AccountBar />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 p-4">{children}</main>
    </div>
  )
}

/** Reports for owners and pharmacists; team and audit trail for owners. */
async function RoleLinks() {
  const { role } = await getCurrentPharmacy()
  if (role === "staff") return null
  return (
    <>
      <Link href="/reports" className="hover:text-foreground">
        Reports
      </Link>
      {role === "owner" && (
        <>
          <Link href="/team" className="hover:text-foreground">
            Team
          </Link>
          <Link href="/audit" className="hover:text-foreground">
            Audit
          </Link>
        </>
      )}
    </>
  )
}

async function AccountBar() {
  const [{ user, pharmacies }, current] = await Promise.all([getMe(), getCurrentPharmacy()])
  return (
    <div className="ml-auto flex items-center gap-3">
      <Suspense fallback={null}>
        <AlertsBell />
      </Suspense>
      <PharmacySwitcher pharmacies={pharmacies} currentId={current.id} />
      {/* ponytail: the seeds name demo pharmacies "... (example data)"; no is_demo column needed */}
      {current.name.includes("(example data)") && (
        <Badge variant="outline" className="border-amber-500 text-amber-700 dark:text-amber-400">
          Example data
        </Badge>
      )}
      <Badge variant="secondary">{current.role}</Badge>
      <span className="hidden text-sm text-muted-foreground sm:inline">{user.fullName}</span>
      <form action={logout}>
        <Button type="submit" variant="ghost" size="sm">
          Sign out
        </Button>
      </form>
    </div>
  )
}
