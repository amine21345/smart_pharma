import { NextResponse, type NextRequest } from "next/server"
import { SESSION_COOKIE } from "@/lib/session"

const PUBLIC_PATHS = ["/login", "/register"]

// Optimistic check only: "is there a session cookie at all?". The real check is the backend
// verifying the JWT on every API call (an expired cookie gets bounced to /login by lib/api.ts).
export function proxy(request: NextRequest) {
  if (!request.cookies.has(SESSION_COOKIE) && !PUBLIC_PATHS.includes(request.nextUrl.pathname)) {
    return NextResponse.redirect(new URL("/login", request.url))
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|ico|webp)$).*)"],
}
