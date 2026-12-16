import { LogOut } from "lucide-react"
import { Suspense } from "react"
import { logout } from "@/app/actions"
import { AlertsBell } from "@/components/alerts-bell"
import { AppNav, AppSidebar } from "@/components/app-sidebar"
import { PharmacySwitcher } from "@/components/pharmacy-switcher"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { findCurrentPharmacy, getMe } from "@/lib/auth"

// Every page in (app)/ requires a session. The sidebar's role-limited links and the account bar read
// it behind <Suspense>, so the shell renders instantly and the page (children) isn't held up.
// ponytail: the sidebar always starts expanded; reading its cookie here would suspend the whole shell.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider className="print:block">
      <AppSidebar>
        <Suspense fallback={<AppNav />}>
          <RoleNav />
        </Suspense>
      </AppSidebar>
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-card/90 px-3 backdrop-blur supports-backdrop-filter:bg-card/80 sm:px-4 print:hidden">
          <SidebarTrigger className="-ml-1 text-muted-foreground" />
          <Suspense fallback={<Skeleton className="h-8 w-full max-w-md" />}>
            <AccountBar />
          </Suspense>
        </header>
        <main id="main" className="mx-auto w-full max-w-[90rem] flex-1 px-4 pb-6 sm:px-6 lg:px-8 print:max-w-none print:p-0">
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}

// The shell must render without a pharmacy (a user with only an organization role): no switcher,
// no bell, no role. Pharmacy pages then redirect to /organization through getCurrentPharmacy().
async function RoleNav() {
  const current = await findCurrentPharmacy()
  return <AppNav role={current?.role} />
}

async function AccountBar() {
  const [{ user, pharmacies }, current] = await Promise.all([getMe(), findCurrentPharmacy()])
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
      {current && (
        <>
          <div className="min-w-0 truncate [&_select]:max-w-[14rem] sm:[&_select]:max-w-xs">
            <PharmacySwitcher pharmacies={pharmacies} currentId={current.id} />
          </div>
          {/* ponytail: the seeds name demo pharmacies "... (example data)"; no is_demo column needed */}
          {current.name.includes("(example data)") && (
            <Badge variant="warning" className="shrink-0">
              Example data
            </Badge>
          )}
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
        {current && (
          <>
            <Suspense fallback={null}>
              <AlertsBell />
            </Suspense>
            <span aria-hidden className="mx-1 hidden h-5 w-px bg-border sm:block" />
          </>
        )}
        <div className="hidden flex-col items-end leading-tight md:flex">
          <span className="text-sm font-medium">{user.fullName}</span>
          {current && <span className="text-xs text-muted-foreground capitalize">{current.role}</span>}
        </div>
        {current && (
          <Badge variant="neutral" className="hidden capitalize sm:inline-flex md:hidden">
            {current.role}
          </Badge>
        )}
        <form action={logout}>
          <Button type="submit" variant="ghost" size="sm" aria-label="Sign out" className="text-muted-foreground">
            <LogOut />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </form>
      </div>
    </div>
  )
}
