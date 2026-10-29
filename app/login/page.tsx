import type { Metadata } from "next"
import Link from "next/link"
import { LoginForm } from "@/components/auth/login-form"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"

export const metadata: Metadata = { title: "Sign in · SmartPharma" }

export default function LoginPage() {
  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in to SmartPharma</CardTitle>
          <CardDescription>Manage your pharmacy&apos;s stock, sales and forecasts.</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm />
        </CardContent>
        <CardFooter className="text-sm text-muted-foreground">
          No account yet?&nbsp;
          <Link href="/register" className="font-medium text-foreground underline underline-offset-4">
            Register your pharmacy
          </Link>
        </CardFooter>
      </Card>
    </main>
  )
}
