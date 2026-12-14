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
 * settling also verifies the operators' signature.
 */
export function gasKillerEstimate(result: AnalyzeTraceResult, nested?: FrameTreeAnalysis): number {
  const alone = result.gas_estimate + result.signature_verification_gas
  return nested ? nestedEstimate(alone, result.pin_all_reads === true, nested) : alone
}

/**
 * The estimate settled as a nested tree, from `alone`, the target-alone estimate with its signature, and whether
 * that estimate pinned the reads. The nested run always prices the struct-log trace, while `alone` may come from
 * the prestate net form, so only nesting's gain over the target alone carries over, not its absolute figure. That
 * gain checks every read, so for a pinned `alone` it applies to the target alone with reads checked
 * (`checked_alone_gas`, or without it the frame tree's own) instead, which would otherwise count the pinned reads'
 * saving twice. Nesting never shows more than `alone`: settling the target alone stays an option.
 * The nested route signs its share link with this too, so the link shows the page's figure.
 */
export function nestedEstimate(alone: number, pinned: boolean, nested: FrameTreeAnalysis): number {
  const base = pinned ? (nested.checked_alone_gas ?? nested.root_only_gas) + nested.signature_verification_gas : alone
  return Math.min(alone, base - (nested.root_only_gas - nested.nested_gas))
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
