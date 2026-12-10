import type { AnalyzeResponse, FrameTreeAnalysis } from "@/lib/wasm/analyzer"

/**
 * A real analyzer run on a protocol's featured transaction (content/protocols), captured so visitors without
 * an account can see what an analysis looks like. The share link and USD price are live, so they're left out.
 */
export interface ExampleAnalysis {
  response: Omit<AnalyzeResponse, "share" | "usdPrice">
  // The nested estimate with the protocol's `owned` contracts, when its saving depends on them.
  nested: { analysis: FrameTreeAnalysis; owned: string[] } | null
}

/** What the example picker shows for each one; the full run loads when it's picked. */
export interface ExampleSummary {
  slug: string
  name: string
  area: string
  fn: string
  description: string
  percent: number
}

// Each loads as its own chunk, so the analyzer page only fetches the one a visitor opens. Only listed protocols
// have one (`listed` in source.config.ts); Aztec's trace is too large for the analyzer, so it has none.
export const EXAMPLE_ANALYSES: Record<string, () => Promise<ExampleAnalysis>> = {
  axelar: () => import("@/content/analyzer-examples/axelar.json").then(asExample),
  "privacy-pools": () => import("@/content/analyzer-examples/privacy-pools.json").then(asExample),
  railgun: () => import("@/content/analyzer-examples/railgun.json").then(asExample),
  securitize: () => import("@/content/analyzer-examples/securitize.json").then(asExample),
}

function asExample(mod: { default: unknown }): ExampleAnalysis {
  return mod.default as ExampleAnalysis
}
