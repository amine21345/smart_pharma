import { CalendarClock, ChartLine, Pill, ShoppingCart } from "lucide-react"

const FEATURES = [
  { icon: CalendarClock, text: "Every batch tracked by expiry; the first to expire is sold first." },
  { icon: ShoppingCart, text: "A counter till with receipts, returns and a daily cash report." },
  { icon: ChartLine, text: "Reorder suggestions from each medicine's demand forecast." },
]

/** Sign-in and register: the dark brand panel of the app's sidebar beside the form. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="hidden flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div className="flex items-center gap-2.5 font-semibold text-sidebar-accent-foreground">
          <span className="flex size-9 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
            <Pill className="size-5" />
          </span>
          <span className="text-lg tracking-tight">SmartPharma</span>
        </div>
        <div className="max-w-md">
          <p className="text-3xl leading-tight font-semibold tracking-tight text-balance text-sidebar-accent-foreground">
            Stock, sales and forecasts for your pharmacy, in one place.
          </p>
          <ul className="mt-8 flex flex-col gap-4 text-sm">
            {FEATURES.map((f) => (
              <li key={f.text} className="flex gap-3">
                <f.icon className="mt-0.5 size-4 shrink-0 text-sidebar-primary" aria-hidden />
                {f.text}
              </li>
            ))}
          </ul>
        </div>
        <span aria-hidden />
      </aside>
      <main className="flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-2.5 font-semibold lg:hidden">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Pill className="size-4" />
            </span>
            SmartPharma
          </div>
          {children}
        </div>
      </main>
    </div>
  )
}
