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
  // Whether a target-alone estimate pinned the reads, which a nested estimate from it depends on.
  pinned: boolean
}

// The link carries the figures themselves, signed, so the share page needs no storage and can't be made
// to show savings the analyzer never reported.
const HASH = /^[0-9a-f]{64}$/
const GAS = /^\d{1,15}$/
const WEI = /^\d{1,30}$/
// 128 bits is plenty against forgery and keeps the link short.
const SIG_BYTES = 16

// The last field: 0 for a target-alone estimate, 1 for a nested one, 2 for a target-alone one that pinned the
// reads. Links signed before pinning carried only 0 and 1, and still verify.
export function signShare(r: SharedResult): string {
  const kind = r.nested ? 1 : r.pinned ? 2 : 0
  const body = [r.network, r.hash.slice(2).toLowerCase(), r.gasUsed, r.estimate, r.gasPrice, kind].join(".")
  return `${body}.${sign(body)}`
}

export function verifyShare(token: string): SharedResult | null {
  const parts = token.split(".")
  if (parts.length !== 7) return null
  const [network, hash, gasUsed, estimate, gasPrice, kind, sig] = parts
  const expected = Buffer.from(sign(parts.slice(0, 6).join(".")), "base64url")
  const given = Buffer.from(sig, "base64url")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  if (
    !NETWORKS.some((n) => n.id === network) ||
    !HASH.test(hash) ||
    !GAS.test(gasUsed) ||
    !GAS.test(estimate) ||
    !WEI.test(gasPrice) ||
    !["0", "1", "2"].includes(kind)
  ) {
    return null
  }
  return {
    network,
    hash: `0x${hash}`,
    gasUsed: Number(gasUsed),
    estimate: Number(estimate),
    gasPrice,
    nested: kind === "1",
    pinned: kind === "2",
  }
}

/**
 * The share link for the nested estimate, from the target-only one, which vouches for the transaction's gas and
 * price and the target-alone estimate, and whether that estimate pinned the reads.
 */
export function nestedShare(
  base: string,
  network: string,
  hash: string,
  nested: FrameTreeAnalysis,
): string | undefined {
  const r = verifyShare(base)
  // Only a target-alone token vouches for a fresh nested figure; a nested one would chain them.
  if (!r || r.nested || r.network !== network || r.hash !== hash.toLowerCase()) return undefined
  return signShare({ ...r, estimate: Math.max(0, nestedEstimate(r.estimate, r.pinned, nested)), nested: true, pinned: false })
}

function sign(body: string): string {
  // Like Better Auth, which reads the same variable, tolerate it unset outside production.
  const secret = process.env.BETTER_AUTH_SECRET || (process.env.NODE_ENV !== "production" ? "dev-share-secret" : undefined)
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set")
  // Domain-separated so a share signature can never stand in for one Better Auth makes with the same secret.
  return createHmac("sha256", `analyzer-share:${secret}`).update(body).digest().subarray(0, SIG_BYTES).toString("base64url")
}
