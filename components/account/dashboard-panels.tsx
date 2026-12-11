"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Spinner } from "@/components/ui/spinner"
import { authClient } from "@/lib/auth-client"

const outlineButton = "border-white/20 bg-transparent text-white hover:bg-white/10"

export function ConfirmEmailBanner({ email, sendFailed = false }: { email: string; sendFailed?: boolean }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle")

  async function resend() {
    setState("sending")
    const { error } = await authClient.signIn.magicLink({ email, callbackURL: "/dashboard", errorCallbackURL: "/login" })
    setState(error ? "error" : "sent")
  }

  return (
    <Alert className="border-amber-500/30 bg-amber-950/40 text-amber-100">
      <AlertTitle className="text-amber-100">Confirm your email</AlertTitle>
      <AlertDescription className="space-y-4 text-amber-100/80">
        {sendFailed && state === "idle" ? (
          <p>
            We couldn't send a confirmation link to <strong className="text-amber-50">{email}</strong>. Resend it to
            use the Gas Analyzer.
          </p>
        ) : (
          <p>
            We sent a confirmation link to <strong className="text-amber-50">{email}</strong>. Click it to use the Gas
            Analyzer. The link expires in 15 minutes.
          </p>
        )}
        <div className="flex items-center gap-3">
          <Button size="sm" variant="outline" onClick={resend} disabled={state === "sending"} className={outlineButton}>
            {state === "sending" ? <><Spinner className="mr-2" />Sending...</> : "Resend confirmation"}
          </Button>
          {state === "sent" && <span className="text-sm">Sent. Check your inbox.</span>}
          {state === "error" && <span className="text-sm text-rose-300">Couldn't send. Try again in a minute.</span>}
        </div>
      </AlertDescription>
    </Alert>
  )
}

export function SignOutButton() {
  const router = useRouter()
  const [pending, setPending] = useState(false)

  async function signOut() {
    setPending(true)
    await authClient.signOut()
    router.push("/")
    router.refresh()
  }

  return (
    <Button size="sm" variant="outline" onClick={signOut} disabled={pending} className={outlineButton}>
      Sign out
    </Button>
  )
}
