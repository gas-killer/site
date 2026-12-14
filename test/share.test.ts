import { describe, expect, it } from "vitest"
import { nestedShare, signShare, verifyShare, type SharedResult } from "@/lib/analyzer/share"
import type { FrameTreeAnalysis } from "@/lib/wasm/analyzer"

const result: SharedResult = {
  network: "ethereum",
  hash: `0x${"ab".repeat(32)}`,
  gasUsed: 1_234_567,
  estimate: 712_345,
  gasPrice: "12345678901",
  nested: false,
  pinned: false,
}

describe("share links", () => {
  it("round-trips the figures", () => {
    expect(verifyShare(signShare(result))).toEqual(result)
  })

  it("keeps a target-alone estimate's pinning, which a client can't then deny", () => {
    expect(verifyShare(signShare({ ...result, pinned: true }))?.pinned).toBe(true)
    const token = signShare({ ...result, pinned: true }).replace(/\.2\.([^.]+)$/, ".0.$1")
    expect(verifyShare(token)).toBeNull()
  })

  it("rejects a tampered figure", () => {
    const token = signShare(result).replace(".712345.", ".12345.")
    expect(verifyShare(token)).toBeNull()
  })

  it("rejects malformed tokens", () => {
    expect(verifyShare("")).toBeNull()
    expect(verifyShare("ethereum.abc")).toBeNull()
    expect(verifyShare(`${signShare(result)}.extra`)).toBeNull()
  })

  it("rejects an unknown network even when signed", () => {
    expect(verifyShare(signShare({ ...result, network: "goerli" }))).toBeNull()
  })

  // A 100,000 gain from nesting.
  const tree = { root_only_gas: 700_000, nested_gas: 600_000, signature_verification_gas: 50_000 } as FrameTreeAnalysis

  it("carries the nested estimate over on the target-alone token's figures", () => {
    const nested = nestedShare(signShare(result), "ethereum", result.hash.toUpperCase().replace("0X", "0x"), tree)
    expect(verifyShare(nested!)).toEqual({ ...result, estimate: 612_345, nested: true })
  })

  it("prices a pinned token's nesting from the checked figure, as the page does", () => {
    const nested = nestedShare(signShare({ ...result, pinned: true }), "ethereum", result.hash, { ...tree, checked_alone_gas: 640_000 })
    expect(verifyShare(nested!)?.estimate).toBe(590_000)
  })

  it("won't nest an already nested share", () => {
    const nested = nestedShare(signShare(result), "ethereum", result.hash, tree)
    expect(nestedShare(nested!, "ethereum", result.hash, tree)).toBeUndefined()
  })

  it("won't carry a share over to another transaction", () => {
    expect(nestedShare(signShare(result), "ethereum", `0x${"cd".repeat(32)}`, tree)).toBeUndefined()
    expect(nestedShare(signShare(result), "sepolia", result.hash, tree)).toBeUndefined()
  })
})
