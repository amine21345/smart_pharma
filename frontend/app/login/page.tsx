import type { Metadata } from "next"
import Link from "next/link"
import { AuthShell } from "@/components/auth/auth-shell"
import { LoginForm } from "@/components/auth/login-form"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"

export const metadata: Metadata = { title: "Sign in · SmartPharma" }

export default function LoginPage() {
  return (
    <AuthShell>
      <Card className="w-full shadow-sm">
        <CardHeader>
          <CardTitle className="text-xl">Sign in</CardTitle>
          <CardDescription>Manage your pharmacy&apos;s stock, sales and forecasts.</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm />
        </CardContent>
        <CardFooter className="border-t text-sm text-muted-foreground">
          No account yet?&nbsp;
          <Link href="/register" className="font-medium text-primary underline-offset-4 hover:underline">
            Register your pharmacy
          </Link>
        </CardFooter>
      </Card>
    </AuthShell>
  )
}
