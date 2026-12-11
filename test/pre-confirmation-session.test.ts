import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { afterAll, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/email", () => ({ sendSignInEmail: vi.fn() }))

const { auth } = await import("@/lib/auth")
const { sendSignInEmail } = await import("@/lib/email")
const analyze = await import("@/app/api/analyze/route")
const { db } = await import("@/lib/db")

const BASE = process.env.BETTER_AUTH_URL!

/** Every cookie a response set, as a Cookie header, so the cookie cache travels with the session token. */
function cookiesFrom(res: Response): string {
  const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0])
  expect(cookies.some((c) => c.startsWith("better-auth.session_token="))).toBe(true)
  return cookies.join("; ")
}

function authRequest(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  return auth.handler(
    new Request(new URL(`/api/auth${path}`, BASE), {
      method: init.method ?? "GET",
      headers: {
        origin: BASE,
        ...(init.body !== undefined && { "content-type": "application/json" }),
        ...(init.cookie && { cookie: init.cookie }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
  )
}

/** The signed-in user's email, or null when the session is gone. Uncached, as the analyzer reads it. */
async function sessionEmail(cookie: string): Promise<string | null> {
  const res = await authRequest("/get-session?disableCookieCache=true", { cookie })
  const body = (await res.json()) as { user?: { email: string } } | null
  return body?.user?.email ?? null
}

function analyzeTx(cookie: string) {
  return analyze.POST(
    new NextRequest(new URL("/api/analyze", BASE), {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ network: "ethereum", txHash: `0x${"ab".repeat(32)}` }),
    }),
  )
}

/**
 * Signup signs a new address in before it's confirmed, so whoever typed someone else's email holds a
 * session for that account. Confirming the email has to revoke it. Better Auth does that (magic-link
 * verify calls `revokeUnprovenAccountAccess`), so this guards a `better-auth` upgrade changing it.
 */
describe("a session from before the email was confirmed", () => {
  afterAll(async () => {
    await db.$client.end()
  })

  it("can't analyze, or stay signed in, once the owner confirms", async () => {
    const email = `owner-${randomUUID()}@example.com`

    const signUp = await authRequest("/sign-up/email-only", { method: "POST", body: { email } })
    expect(signUp.status).toBe(200)
    expect(await signUp.json()).toEqual({ created: true })
    const attacker = cookiesFrom(signUp)

    expect(await sessionEmail(attacker)).toBe(email)
    expect((await analyzeTx(attacker)).status).toBe(403)

    const sent = await authRequest("/sign-in/magic-link", {
      method: "POST",
      body: { email, callbackURL: "/dashboard" },
    })
    expect(sent.status).toBe(200)
    const link = vi.mocked(sendSignInEmail).mock.calls.find(([to]) => to === email)?.[1]
    expect(link).toBeDefined()

    const verified = await auth.handler(new Request(link!, { headers: { origin: BASE } }))
    expect(verified.status).toBe(302)
    expect(verified.headers.get("location")).not.toContain("error")
    const owner = cookiesFrom(verified)

    expect(await sessionEmail(attacker)).toBeNull()
    expect([401, 403]).toContain((await analyzeTx(attacker)).status)
    expect(await sessionEmail(owner)).toBe(email)
  })
})
