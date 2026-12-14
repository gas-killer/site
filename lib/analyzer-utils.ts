import type { AnalyzeTraceResult, FrameTreeAnalysis } from "@/lib/wasm/analyzer"

export function formatGas(gas: number): string {
  return gas.toLocaleString()
}

/**
 * Whether at least half of a transaction's gas was spent inside the contracts it called. Those calls run
 * natively when Gas Killer settles, so that gas can't be saved, and it, not verification, is why such a
 * transaction shows no savings.
 */
export function mostGasInCallees(nativeCallGas: number, gasUsed: number): boolean {
  return gasUsed > 0 && nativeCallGas * 2 >= gasUsed
}

/**
 * Gas the transaction would cost settled through Gas Killer. The analyzer's estimate covers the state updates;
 * settling also verifies the operators' signature. The nested run always prices the struct-log trace, while
 * `result` may come from the prestate net form, so only nesting's gain over the target alone carries over, not
 * its absolute figure. That gain checks every read, so for a `result` that pinned them it applies to the target
 * alone with reads checked (`checked_alone_gas`) instead, which would otherwise count the pinned reads' saving
 * twice.
 */
export function gasKillerEstimate(result: AnalyzeTraceResult, nested?: FrameTreeAnalysis): number {
  if (!nested) return result.gas_estimate + result.signature_verification_gas
  return nestedAloneGas(result, nested) + result.signature_verification_gas - (nested.root_only_gas - nested.nested_gas)
}

// The target-alone figure nesting's gain applies to: an unpinned result's own, as before reads were pinned. A
// pinned one takes the checked run's, or without it the frame tree's own, priced the same way as its nested figure.
function nestedAloneGas(result: AnalyzeTraceResult, nested: FrameTreeAnalysis): number {
  if (!result.pin_all_reads) return result.gas_estimate
  return nested.checked_alone_gas ?? nested.root_only_gas
}

/** Percent of `gasUsed` that settling for `estimate` saves; negative when it costs more. */
export function savedPercent(gasUsed: number, estimate: number): number {
  return gasUsed > 0 ? ((gasUsed - estimate) / gasUsed) * 100 : 0
}

export function shareText(percent: number): string {
  return `I could cut this transaction's gas by ${Math.round(percent)}% with Gas Killer.`
}

/** Gas at `gasPrice` wei, in the native token, to three significant digits. */
export function formatNative(gas: number, gasPrice: string, symbol?: string): string {
  const native = Number(BigInt(gas) * BigInt(gasPrice)) / 1e18
  return `${native.toLocaleString(undefined, { maximumSignificantDigits: 3 })} ${symbol ?? ""}`.trim()
}
