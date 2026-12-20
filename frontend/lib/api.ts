import "server-only"
import { redirect } from "next/navigation"
import { getToken } from "./session"

// Server-side only, so this is a runtime env var (no NEXT_PUBLIC_, no rebuild to change it).
const API_URL = process.env.API_URL ?? "http://localhost:3001/api"

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown // parsed JSON error body, for endpoints with structured errors
  ) {
    super(message)
  }
}

/**
 * Call the NestJS API with the session's JWT.
 * `auth: false` for login/register, where a 401 means "wrong password", not "session expired".
 */
export async function api<T>(path: string, { auth = true, ...init }: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const token = auth ? await getToken() : undefined
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      // FormData (file upload) sets its own multipart Content-Type with the boundary
      ...(!(init.body instanceof FormData) && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...init.headers,
    },
  })
  if (res.status === 401 && auth) redirect("/login") // missing or expired session
  if (!res.ok) {
    // NestJS errors look like { message: string | string[] } (arrays come from validation)
    const body = await res.json().catch(() => null)
    const message = body?.message
    throw new ApiError(res.status, Array.isArray(message) ? message.join(", ") : (message || res.statusText || `HTTP ${res.status}`), body)
  }
  if (res.status === 204) return undefined as T // dismiss, restore, deletes: no body
  return res.json() as Promise<T>
}
