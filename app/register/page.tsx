import type { Metadata } from "next"
import Link from "next/link"
import { AuthShell } from "@/components/auth/auth-shell"
import { RegisterForm } from "@/components/auth/register-form"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"

export const metadata: Metadata = { title: "Register · SmartPharma" }

export default function RegisterPage() {
  return (
    <AuthShell>
      <Card className="w-full shadow-sm">
        <CardHeader>
          <CardTitle className="text-xl">Register your pharmacy</CardTitle>
          <CardDescription>You&apos;ll be its owner and can invite your team later.</CardDescription>
        </CardHeader>
        <CardContent>
          <RegisterForm />
        </CardContent>
        <CardFooter className="border-t text-sm text-muted-foreground">
          Already registered?&nbsp;
          <Link href="/login" className="font-medium text-primary underline-offset-4 hover:underline">
            Sign in
          </Link>
        </CardFooter>
      </Card>
    </AuthShell>
  )
}
