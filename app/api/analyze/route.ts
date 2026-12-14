import { NextRequest } from "next/server"
import { analyzerAccess } from "@/lib/analyzer/access"
import { calleesFromCallFrame } from "@/lib/analyzer/callees"
import {
  AnalyzerError,
  DEFAULT_ESTIMATOR_ADDRESS,
  fetchPrestate,
  fetchPrestateTraces,
  fetchTrace,
  chainIdFor,
  fetchTransactionInfo,
  type PrestateTraces,
  rpcUrlFor,
  traceTooLarge,
} from "@/lib/analyzer/trace"
import { usdPrice } from "@/lib/analyzer/price"
import { oneAtATime } from "@/lib/analyzer/serial"
import { signShare } from "@/lib/analyzer/share"
import { type AnalyzerRun, failRun, recordRun, startRun } from "@/lib/analyzer/usage"
import { analyzePrestate, analyzeTrace, type AnalyzeResponse, type AnalyzeTraceResult } from "@/lib/wasm/analyzer"

// Hobby's ceiling. Traces are analyzed here rather than in the browser because they routinely run
// to tens of MB, far past the 4.5MB a function may return.
export const maxDuration = 60

const TX_HASH = /^0x[0-9a-fA-F]{64}$/
// Every step after auth fits inside this, leaving maxDuration's last 5s to respond. The receipt (8s)
// and prestate tracers (6s) run together, then the prestate analysis (3s); the struct-log path gets
// whatever is left, rather than fixed slices that would cut a big trace off with time to spare.
const BUDGET_MS = 55_000
const PRESTATE_ANALYSIS_TIMEOUT_MS = 3_000
const MAX_TURN_WAIT_MS = 10_000
// The least time worth starting a struct-log download and analysis with.
const MIN_TRACE_WORK_MS = 10_000
// Held back from the download so a trace that arrives late can still be analyzed.
const MIN_ANALYSIS_MS = 5_000

const OUTCOME_STATUS = { rpc: 502, analysis: 422, timeout: 504, crashed: 500 } as const

export async function POST(request: NextRequest) {
  const deadline = Date.now() + BUDGET_MS
  const access = await analyzerAccess(request.headers)
  if ("denied" in access) return access.denied
  const run = startRun(access.userId, "analyze")
  return recordRun(run, await analyze(request, run, deadline))
}

async function analyze(request: NextRequest, run: AnalyzerRun, deadline: number): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { network?: unknown; txHash?: unknown } | null
  const network = body?.network
  const txHash = typeof body?.txHash === "string" ? body.txHash.trim() : ""
  run.network = typeof network === "string" ? network : null
  run.txHash = txHash || null
  if (typeof network !== "string" || !TX_HASH.test(txHash)) {
    return failRun(run, 400, "Enter a 0x-prefixed, 32-byte transaction hash")
  }

  try {
    const url = rpcUrlFor(network)
    // Fetched alongside the receipt since they need only the hash; any failure just means the full trace.
    const [info, prestate] = await Promise.all([
      fetchTransactionInfo(url, txHash, chainIdFor(network)),
      fetchPrestateTraces(url, txHash).catch((e: unknown) => (e instanceof Error ? e.message : String(e))),
    ])
    run.target = info.to
    run.gasUsed = info.gasUsed
    const prestateDiff = typeof prestate === "string" ? null : prestate.diff
    let pinnedError: string | null = null
    const [analysis, price] = await Promise.all([
      // First with every read pinned by its code, the largest saving the analysis finds. That needs the full trace
      // with the callees replayed; when it can't run, the estimate falls back to the reads checked.
      fromTrace(url, network, txHash, info, prestateDiff, true, deadline).then(
        (result) => ({ result, method: "trace" as const, prestateSkipped: null }),
        async (e: unknown) => {
          pinnedError = e instanceof Error ? e.message : String(e)
          const pre = await fromPrestate(prestate, info)
          if (pre.result) return { result: pre.result, method: "prestate" as const, prestateSkipped: null }
          // A trace too large or too slow to analyze pinned is no quicker unpinned.
          if (e instanceof AnalyzerError && (e.code === "trace_too_large" || e.status === 504)) throw e
          return {
            result: await fromTrace(url, network, txHash, info, prestateDiff, false, deadline),
            method: "trace" as const,
            prestateSkipped: pre.skipped,
          }
        },
      ),
      usdPrice(network),
    ])
    const estimate = analysis.result.gas_estimate + analysis.result.signature_verification_gas
    run.method = analysis.method
    run.estimate = estimate
    run.details = {
      prestateSkipped: analysis.prestateSkipped,
      isHeuristic: analysis.result.is_heuristic,
      stateUpdateCount: analysis.result.state_update_count,
      calleesExecuted: analysis.result.callees_executed,
      replayError: analysis.result.replay_error,
      skippedOpcodes: analysis.result.skipped_opcodes,
      pinAllReads: analysis.result.pin_all_reads ?? false,
      pinnedError,
    }

    const response: AnalyzeResponse = {
      ...analysis,
      share: signShare({
        network,
        hash: txHash,
        gasUsed: info.gasUsed,
        estimate,
        gasPrice: info.effectiveGasPrice.toString(),
        nested: false,
      }),
      tx: {
        hash: txHash,
        network,
        blockNumber: info.blockNumber.toString(),
        from: info.from,
        to: info.to,
        gasUsed: info.gasUsed,
        effectiveGasPrice: info.effectiveGasPrice.toString(),
      },
      usdPrice: price,
      callees: typeof prestate === "string" ? null : info.to ? calleesFromCallFrame(prestate.frame, info.to) : [],
    }
    return Response.json(response)
  } catch (e) {
    if (e instanceof AnalyzerError) return failRun(run, e.status, e.message, e.code)
    console.error("analyze failed", e)
    return failRun(run, 500, "Analysis failed unexpectedly")
  }
}

type Info = Awaited<ReturnType<typeof fetchTransactionInfo>>

/**
 * The analysis from the prestate tracers, which stay small however much the call computes, or why it
 * can't be used: the tracers failed, or the call has no net form.
 */
async function fromPrestate(
  traces: PrestateTraces | string,
  info: Info,
): Promise<{ result: AnalyzeTraceResult; skipped?: never } | { result?: never; skipped: string }> {
  if (typeof traces === "string") return { skipped: `prestate tracers failed: ${traces}` }
  if (!info.to) return { skipped: "transaction has no target address" }
  const outcome = await analyzePrestate(
    traces,
    info.to,
    DEFAULT_ESTIMATOR_ADDRESS,
    info.from,
    info.blockNumber,
    info.value,
    PRESTATE_ANALYSIS_TIMEOUT_MS,
  )
  if (!outcome.ok) {
    if (outcome.kind === "crashed") console.error("prestate analyzer worker crashed", outcome.message)
    return { skipped: `prestate analysis failed: ${outcome.message}` }
  }
  return outcome.eligible ? { result: outcome.result } : { skipped: outcome.reason }
}

/**
 * The analysis from the full struct-log trace, one per instance at a time since traces can be huge.
 * The wait, download and analysis share what's left before `deadline`. `prestateDiff`, when the
 * prestate tracers ran, gives the analysis the state the transaction started from. `pinAllReads` needs the
 * callees replayed, so it fails rather than fall back when their prestate can't be fetched, or when the replay
 * fails; the caller falls back instead.
 */
async function fromTrace(
  url: string,
  network: string,
  txHash: string,
  info: Info,
  prestateDiff: string | null,
  pinAllReads: boolean,
  deadline: number,
): Promise<AnalyzeTraceResult> {
  const turnWait = Math.min(MAX_TURN_WAIT_MS, deadline - Date.now() - MIN_TRACE_WORK_MS)
  if (turnWait < 0) throw new AnalyzerError(504, "Analyzing this transaction took too long.")
  return oneAtATime(turnWait, async () => {
    const started = Date.now()
    // Fetched alongside the trace, which takes longer; without it the callees' gas comes from the trace.
    const [trace, prestate] = await Promise.all([
      fetchTrace(url, txHash, deadline - started - MIN_ANALYSIS_MS).catch((e: unknown) => {
        console.log(
          `analyzer trace: network=${network} fetch_ms=${Date.now() - started} outcome=fetch_failed` +
            ` error=${e instanceof Error ? e.message : String(e)}`,
        )
        throw e
      }),
      info.to ? fetchPrestate(url, txHash).catch(() => null) : null,
    ])
    if (pinAllReads && !prestate) {
      throw new AnalyzerError(502, "Pinning reads replays the contracts this transaction calls, and their state couldn't be fetched.")
    }
    const fetched = Date.now()
    const size = trace.byteLength
    const outcome = await analyzeTrace(
      trace,
      DEFAULT_ESTIMATOR_ADDRESS,
      info.from,
      info.blockNumber,
      info.to,
      info.value,
      // The analyzer seeds the diff into the origin's storage, so it refuses one without an origin.
      info.to ? prestateDiff : null,
      prestate ? { prestate, gasPrice: info.effectiveGasPrice, timestamp: info.blockTimestamp, chainId: info.chainId } : null,
      pinAllReads,
      deadline - fetched,
    )
    // One line per struct-log analysis, for tuning MAX_TRACE_BYTES and the budget from real traffic.
    console.log(
      `analyzer trace: network=${network} mb=${(size / 1e6).toFixed(1)} fetch_ms=${fetched - started}` +
        ` analysis_ms=${Date.now() - fetched} budget_ms=${deadline - fetched}` +
        ` wasm_mb=${outcome.wasmBytes === undefined ? "?" : (outcome.wasmBytes / 1e6).toFixed(0)}` +
        // The instance's peak resident memory so far; Hobby kills it at 2GB.
        ` peak_rss_mb=${(process.resourceUsage().maxRSS / 1024).toFixed(0)}` +
        ` outcome=${outcome.ok ? "ok" : outcome.kind}` +
        ` replay=${!prestate ? "none" : outcome.ok ? (outcome.result.callees_executed ? "ok" : "failed") : "?"}`,
    )
    if (outcome.ok && outcome.result.replay_error) {
      console.log(`analyzer replay failed: network=${network} tx=${txHash} error=${outcome.result.replay_error.slice(0, 300)}`)
    }
    if (outcome.ok) return outcome.result
    if (outcome.kind === "too_large") throw traceTooLarge(`RPC error: ${outcome.message}`)
    if (outcome.kind === "crashed") console.error("analyzer worker crashed", outcome.message)
    const message = outcome.kind === "crashed" ? "Analysis failed unexpectedly" : outcome.message
    throw new AnalyzerError(OUTCOME_STATUS[outcome.kind], message)
  })
}
