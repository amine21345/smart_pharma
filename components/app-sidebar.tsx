"use client"

import {
  BarChart3,
  BrainCircuit,
  Building2,
  ClipboardCheck,
  ClipboardList,
  LayoutDashboard,
  type LucideIcon,
  Package,
  Pill,
  Receipt,
  ScrollText,
  ShoppingCart,
  Truck,
  Users,
} from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Suspense } from "react"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"

type Role = "owner" | "pharmacist" | "staff"
type NavItem = { group: string; label: string; href: string; icon: LucideIcon; roles?: Role[] }

/** The whole navigation. Add a page with one entry; `roles` limits who sees it (the pages check too). */
export const NAV: NavItem[] = [
  { group: "Overview", label: "Dashboard", href: "/", icon: LayoutDashboard },
  { group: "Overview", label: "Organization", href: "/organization", icon: Building2 },
  { group: "Sell", label: "POS", href: "/pos", icon: ShoppingCart },
  { group: "Sell", label: "Sales", href: "/sales", icon: Receipt },
  { group: "Stock", label: "Inventory", href: "/inventory", icon: Package },
  { group: "Stock", label: "Counts", href: "/inventory/counts", icon: ClipboardCheck },
  { group: "Stock", label: "Replenishment", href: "/replenishment", icon: ClipboardList },
  { group: "Stock", label: "Orders", href: "/purchase-orders", icon: Truck },
  { group: "Insights", label: "Model", href: "/model", icon: BrainCircuit },
  { group: "Insights", label: "Reports", href: "/reports", icon: BarChart3, roles: ["owner", "pharmacist"] },
  { group: "Admin", label: "Team", href: "/team", icon: Users, roles: ["owner"] },
  { group: "Admin", label: "Audit", href: "/audit", icon: ScrollText, roles: ["owner"] },
]

/** Longest matching href wins, so /inventory/counts/x lights Counts, not Inventory. */
function activeHref(pathname: string, items: NavItem[]) {
  const hits = items.filter((i) => (i.href === "/" ? pathname === "/" : pathname === i.href || pathname.startsWith(`${i.href}/`)))
  return hits.sort((a, b) => b.href.length - a.href.length)[0]?.href
}

/**
 * The frame; `children` is the menu (<AppNav>). The frame must not sit inside a Suspense boundary:
 * the sidebar swaps to a sheet once it knows the screen is small, and a boundary hydrating after
 * that swap would no longer match the server HTML.
 */
export function AppSidebar({ children }: { children: React.ReactNode }) {
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="h-14 justify-center border-b border-sidebar-border px-3 group-data-[collapsible=icon]:px-2">
        <Link href="/" className="flex items-center gap-2.5 rounded-md font-semibold text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
            <Pill className="size-4" />
          </span>
          <span className="truncate text-[15px] tracking-tight group-data-[collapsible=icon]:hidden">SmartPharma</span>
        </Link>
      </SidebarHeader>
      <SidebarContent className="py-2">
        <nav aria-label="Main">{children}</nav>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}

/** `role` undefined while the membership loads: role-limited entries stay hidden until then. */
export function AppNav({ role }: { role?: Role }) {
  const items = NAV.filter((i) => !i.roles || (role && i.roles.includes(role)))
  // usePathname suspends on routes with unknown dynamic params (/inventory/[id]): the fallback is
  // the same menu without an active entry, so the shell still prerenders.
  return (
    <Suspense fallback={<NavGroups items={items} />}>
      <ActiveNavGroups items={items} />
    </Suspense>
  )
}

function ActiveNavGroups({ items }: { items: NavItem[] }) {
  return <NavGroups items={items} active={activeHref(usePathname(), items)} />
}

function NavGroups({ items, active }: { items: NavItem[]; active?: string }) {
  const { isMobile, setOpenMobile } = useSidebar()
  const groups = [...new Set(items.map((i) => i.group))]
  return groups.map((group) => (
    <SidebarGroup key={group} className="py-1.5">
      <SidebarGroupLabel className="h-7 text-[11px] font-semibold tracking-wide text-sidebar-foreground/60">{group}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.5">
          {items
            .filter((i) => i.group === group)
            .map((i) => (
              <SidebarMenuItem key={i.href}>
                <SidebarMenuButton
                  isActive={i.href === active}
                  tooltip={i.label}
                  className="h-9 text-sidebar-foreground data-active:bg-sidebar-accent data-active:text-sidebar-accent-foreground data-active:shadow-[inset_2px_0_0_var(--sidebar-primary)] data-active:[&_svg]:text-sidebar-primary"
                  render={
                    <Link href={i.href} aria-current={i.href === active ? "page" : undefined} onClick={() => isMobile && setOpenMobile(false)} />
                  }
                >
                  <i.icon />
                  <span>{i.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ))
}
