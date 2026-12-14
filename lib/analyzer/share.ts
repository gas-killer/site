import "server-only"
import { createHmac, timingSafeEqual } from "node:crypto"
import { nestedEstimate } from "@/lib/analyzer-utils"
import { NETWORKS } from "@/lib/networks"
import type { FrameTreeAnalysis } from "@/lib/wasm/analyzer"

/** The figures a share link shows, as the analyzer produced them. */
export interface SharedResult {
  network: string
  hash: string
  gasUsed: number
  // With Gas Killer, signature verification included.
  estimate: number
  // Wei, as a decimal string.
  gasPrice: string
  nested: boolean
}

// The link carries the figures themselves, signed, so the share page needs no storage and can't be made
// to show savings the analyzer never reported.
const HASH = /^[0-9a-f]{64}$/
const GAS = /^\d{1,15}$/
const WEI = /^\d{1,30}$/
// 128 bits is plenty against forgery and keeps the link short.
const SIG_BYTES = 16

export function signShare(r: SharedResult): string {
  const body = [r.network, r.hash.slice(2).toLowerCase(), r.gasUsed, r.estimate, r.gasPrice, r.nested ? 1 : 0].join(".")
  return `${body}.${sign(body)}`
}

export function verifyShare(token: string): SharedResult | null {
  const parts = token.split(".")
  if (parts.length !== 7) return null
  const [network, hash, gasUsed, estimate, gasPrice, nested, sig] = parts
  const expected = Buffer.from(sign(parts.slice(0, 6).join(".")), "base64url")
  const given = Buffer.from(sig, "base64url")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  if (
    !NETWORKS.some((n) => n.id === network) ||
    !HASH.test(hash) ||
    !GAS.test(gasUsed) ||
    !GAS.test(estimate) ||
    !WEI.test(gasPrice) ||
    (nested !== "0" && nested !== "1")
  ) {
    return null
  }
  return {
    network,
    hash: `0x${hash}`,
    gasUsed: Number(gasUsed),
    estimate: Number(estimate),
    gasPrice,
    nested: nested === "1",
  }
}

/**
 * The share link for the nested estimate, from the target-only one, which vouches for the transaction's gas and
 * price and the target-alone estimate. `pinned` says whether that estimate pinned the reads, as the page saw it.
 */
export function nestedShare(
  base: string,
  network: string,
  hash: string,
  pinned: boolean,
  nested: FrameTreeAnalysis,
): string | undefined {
  const r = verifyShare(base)
  // Only a target-alone token vouches for a fresh nested figure; a nested one would chain them.
  if (!r || r.nested || r.network !== network || r.hash !== hash.toLowerCase()) return undefined
  return signShare({ ...r, estimate: Math.max(0, nestedEstimate(r.estimate, pinned, nested)), nested: true })
}

function sign(body: string): string {
  // Like Better Auth, which reads the same variable, tolerate it unset outside production.
  const secret = process.env.BETTER_AUTH_SECRET || (process.env.NODE_ENV !== "production" ? "dev-share-secret" : undefined)
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set")
  // Domain-separated so a share signature can never stand in for one Better Auth makes with the same secret.
  return createHmac("sha256", `analyzer-share:${secret}`).update(body).digest().subarray(0, SIG_BYTES).toString("base64url")
}
