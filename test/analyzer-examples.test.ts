import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { EXAMPLE_ANALYSES } from "@/lib/analyzer-examples"
import { gasKillerEstimate } from "@/lib/analyzer-utils"

const PROTOCOLS = path.join(import.meta.dirname, "../content/protocols")

function frontmatter(slug: string, key: string): string | undefined {
  const source = fs.readFileSync(path.join(PROTOCOLS, `${slug}.mdx`), "utf8")
  return source.match(new RegExp(`^${key}: "?([^"\\n]*)"?$`, "m"))?.[1]
}

describe("example analyses", () => {
  // A protocol page that features a new transaction needs its example recaptured too.
  it.each(Object.keys(EXAMPLE_ANALYSES))("%s runs the transaction its protocol page features", async (slug) => {
    const { response, nested } = await EXAMPLE_ANALYSES[slug]()
    expect(response.tx.hash).toBe(frontmatter(slug, "tx"))
    expect(response.tx.network).toBe(frontmatter(slug, "network"))
    expect(nested?.owned.join(",")).toBe(frontmatter(slug, "owned"))
  })

  // The analyzer pins every read whenever it can, so an example has to show that run too.
  it.each(Object.keys(EXAMPLE_ANALYSES))("%s pins every read, as the analyzer does", async (slug) => {
    const { response } = await EXAMPLE_ANALYSES[slug]()
    expect(response.result.pin_all_reads).toBe(true)
  })

  it("prices the saving as the protocol page reports it", async () => {
    const { response, nested } = await EXAMPLE_ANALYSES["privacy-pools"]()
    expect(response.tx.gasUsed - gasKillerEstimate(response.result, nested?.analysis)).toBe(270_638)
  })

  it("counts what nesting gains over the target alone", async () => {
    const { response, nested } = await EXAMPLE_ANALYSES.securitize()
    const { checked_alone_gas, root_only_gas, nested_gas } = nested!.analysis
    // Nesting's gain applies to the target alone with reads checked, not to the pinned estimate.
    expect(gasKillerEstimate(response.result, nested!.analysis)).toBe(
      checked_alone_gas! + response.result.signature_verification_gas - (root_only_gas - nested_gas),
    )
    expect(response.tx.gasUsed - gasKillerEstimate(response.result, nested!.analysis)).toBe(696_469)
  })
})
