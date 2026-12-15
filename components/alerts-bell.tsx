import { AlertsBellDialog } from "@/components/alerts-bell-dialog"
import { getNotifications } from "@/lib/automation"

/** Server part of the header bell (render inside <Suspense>). */
export async function AlertsBell() {
  const { unread, alerts } = await getNotifications()
  return <AlertsBellDialog unread={unread} alerts={alerts} />
}
