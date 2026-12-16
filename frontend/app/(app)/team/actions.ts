"use server"

import { refresh } from "next/cache"
import type { FormState } from "@/components/form-dialog"
import { ApiError, api } from "@/lib/api"
import { pharmacyPath } from "@/lib/inventory"

// Owner only; the backend checks the role and keeps at least one owner (409 otherwise).
async function run(call: () => Promise<unknown>, values?: Record<string, string>): Promise<FormState> {
  try {
    await call()
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    return { error: err.status === 403 ? "Only an owner can manage the team." : err.message, values }
  }
  refresh()
  return { ok: true }
}

export async function addMember(_: FormState, form: FormData): Promise<FormState> {
  const values = { email: String(form.get("email") ?? "").trim(), role: String(form.get("role") ?? "staff") }
  return run(
    async () => api(`${await pharmacyPath()}/members`, { method: "POST", body: JSON.stringify(values) }),
    values,
  )
}

export async function changeRole(userId: string, _: FormState, form: FormData): Promise<FormState> {
  const role = String(form.get("role") ?? "")
  return run(async () =>
    api(`${await pharmacyPath()}/members/${userId}`, { method: "PATCH", body: JSON.stringify({ role }) }),
  )
}

export async function removeMember(userId: string): Promise<FormState> {
  return run(async () => api(`${await pharmacyPath()}/members/${userId}`, { method: "DELETE" }))
}
