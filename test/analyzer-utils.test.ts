import { describe, expect, it } from "vitest"
import { gasKillerEstimate, mostGasInCallees } from "@/lib/analyzer-utils"
import type { AnalyzeTraceResult, FrameTreeAnalysis } from "@/lib/wasm/analyzer"

describe("mostGasInCallees", () => {
  it("holds once the callees spent at least half the gas", () => {
    // Railgun 0x7c731150…: a SNARK check inside the wallet its RelayAdapt root calls.
    expect(mostGasInCallees(1_085_359, 1_120_780)).toBe(true)
    expect(mostGasInCallees(500, 1_000)).toBe(true)
    expect(mostGasInCallees(499, 1_000)).toBe(false)
  })

  it("doesn't hold without calls or gas", () => {
    expect(mostGasInCallees(0, 1_000)).toBe(false)
    expect(mostGasInCallees(0, 0)).toBe(false)
  })
})

describe("gasKillerEstimate", () => {
  const result = { gas_estimate: 300_000, signature_verification_gas: 50_000 } as AnalyzeTraceResult
  const tree = { root_only_gas: 340_000, nested_gas: 200_000, signature_verification_gas: 50_000 } as FrameTreeAnalysis

  it("is the target alone without a nested run", () => {
    expect(gasKillerEstimate(result)).toBe(350_000)
  })

  it("applies nesting's gain to the target alone with reads checked", () => {
    expect(gasKillerEstimate({ ...result, pin_all_reads: true }, { ...tree, checked_alone_gas: 330_000 })).toBe(240_000)
  })

  it("prices a pinned result's nesting from the frame tree alone when the checked run is missing", () => {
    // Applying the checked gain to the pinned 300,000 would count the pinned reads' saving twice.
    expect(gasKillerEstimate({ ...result, pin_all_reads: true }, tree)).toBe(250_000)
  })

  it("applies the gain to an unpinned result's own figure, as before", () => {
    expect(gasKillerEstimate(result, tree)).toBe(210_000)
    // A prestate-form result keeps its own figure even when the checked run priced the trace differently.
    expect(gasKillerEstimate(result, { ...tree, checked_alone_gas: 360_000 })).toBe(210_000)
  })

  it("never shows nesting costing more than the target alone", () => {
    // Checked 500,000 less a 20,000 gain is 480,000 + 50,000, past the pinned target alone's 350,000.
    const small = { ...tree, nested_gas: 320_000, checked_alone_gas: 500_000 }
    expect(gasKillerEstimate({ ...result, pin_all_reads: true }, small)).toBe(350_000)
  })
})
