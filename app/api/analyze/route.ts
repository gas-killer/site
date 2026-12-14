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
import { analyzePrestate, analyzeTrace, type AnalyzeResponse, type AnalyzeTraceResult, type Failure } from "@/lib/wasm/analyzer"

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
    const [analysis, price] = await Promise.all([analyzeTransaction(url, network, txHash, info, prestate, deadline), usdPrice(network)])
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
      pinnedError: analysis.pinnedError,
    }

    const response: AnalyzeResponse = {
      result: analysis.result,
      method: analysis.method,
      prestateSkipped: analysis.prestateSkipped,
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
type PrestateOutcome = { result: AnalyzeTraceResult; skipped?: never } | { result?: never; skipped: string }

async function fromPrestate(traces: PrestateTraces | string, info: Info): Promise<PrestateOutcome> {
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

type Analysis = {
  result: AnalyzeTraceResult
  method: "prestate" | "trace"
  // Why the prestate form wasn't used, when the trace was and the prestate form was looked at.
  prestateSkipped: string | null
  // Why the run couldn't pin every read, when it couldn't.
  pinnedError: string | null
}

/**
 * The transaction's estimate, from the struct-log trace with every read pinned by its code when that can run: the
 * largest saving the analysis finds. The prestate analysis stands in when pinning can't run, and when the trace
 * can't be had at all (the instance is busy, or it's too large or too slow). Otherwise the trace already
 * downloaded is analyzed again with its reads checked.
 */
async function analyzeTransaction(
  url: string,
  network: string,
  txHash: string,
  info: Info,
  prestate: PrestateTraces | string,
  deadline: number,
): Promise<Analysis> {
  // Started only when it's needed, so its wasm worker never runs beside a large trace's, and at most once.
  let started: Promise<PrestateOutcome> | undefined
  const pre = (): Promise<PrestateOutcome> =>
    (started ??= fromPrestate(prestate, info).catch(
      (e: unknown): PrestateOutcome => ({ skipped: `prestate analysis failed: ${errorText(e)}` }),
    ))
  try {
    return await fromTrace(url, network, txHash, info, typeof prestate === "string" ? null : prestate.diff, pre, deadline)
  } catch (e) {
    const fallback = await pre()
    if (fallback.result) {
      return { result: fallback.result, method: "prestate", prestateSkipped: null, pinnedError: errorText(e) }
    }
    throw e
  }
}

/**
 * The analysis from the full struct-log trace, one per instance at a time since traces can be huge. The wait,
 * download and analyses share what's left before `deadline`, and the trace is downloaded once: the worker hands
 * it back for the run that checks reads when the pinned one fails. `prestateDiff`, when the prestate tracers ran,
 * gives the analysis the state the transaction started from.
 */
async function fromTrace(
  url: string,
  network: string,
  txHash: string,
  info: Info,
  prestateDiff: string | null,
  pre: () => Promise<PrestateOutcome>,
  deadline: number,
): Promise<Analysis> {
  const turnWait = Math.min(MAX_TURN_WAIT_MS, deadline - Date.now() - MIN_TRACE_WORK_MS)
  if (turnWait < 0) throw new AnalyzerError(504, "Analyzing this transaction took too long.")
  return oneAtATime(turnWait, async () => {
    const started = Date.now()
    // Fetched alongside the trace, which takes longer; without it the callees' gas comes from the trace, and no
    // read can be pinned.
    const [downloaded, prestate] = await Promise.all([
      fetchTrace(url, txHash, deadline - started - MIN_ANALYSIS_MS).catch((e: unknown) => {
        console.log(
          `analyzer trace: network=${network} fetch_ms=${Date.now() - started} outcome=fetch_failed` +
            ` error=${e instanceof Error ? e.message : String(e)}`,
        )
        throw e
      }),
      info.to ? fetchPrestate(url, txHash).catch(() => null) : null,
    ])
    const fetched = Date.now()
    const size = downloaded.byteLength
    const replay = prestate
      ? { prestate, gasPrice: info.effectiveGasPrice, timestamp: info.blockTimestamp, chainId: info.chainId }
      : null
    const analyze = async (bytes: Uint8Array, pinAllReads: boolean) => {
      const begun = Date.now()
      const outcome = await analyzeTrace(
        bytes,
        DEFAULT_ESTIMATOR_ADDRESS,
        info.from,
        info.blockNumber,
        info.to,
        info.value,
        // The analyzer seeds the diff into the origin's storage, so it refuses one without an origin.
        info.to ? prestateDiff : null,
        replay,
        pinAllReads,
        deadline - begun,
      )
      // One line per struct-log analysis, for tuning MAX_TRACE_BYTES and the budget from real traffic.
      console.log(
        `analyzer trace: network=${network} mb=${(size / 1e6).toFixed(1)} fetch_ms=${fetched - started}` +
          ` analysis_ms=${Date.now() - begun} budget_ms=${deadline - begun} pinned=${pinAllReads}` +
          ` wasm_mb=${outcome.wasmBytes === undefined ? "?" : (outcome.wasmBytes / 1e6).toFixed(0)}` +
          // The instance's peak resident memory so far; Hobby kills it at 2GB.
          ` peak_rss_mb=${(process.resourceUsage().maxRSS / 1024).toFixed(0)}` +
          ` outcome=${outcome.ok ? "ok" : outcome.kind}` +
          ` replay=${!prestate ? "none" : outcome.ok ? (outcome.result.callees_executed ? "ok" : "failed") : "?"}`,
      )
      if (outcome.ok && outcome.result.replay_error) {
        console.log(`analyzer replay failed: network=${network} tx=${txHash} error=${outcome.result.replay_error.slice(0, 300)}`)
      }
      return outcome
    }

    // Pinning replays the callees, so it needs their prestate and a target.
    let bytes: Uint8Array | undefined = downloaded
    let failed: Failure | undefined
    let pinnedError = !info.to ? "transaction has no target address" : replay ? null : "the callees' prestate couldn't be fetched"
    if (!pinnedError) {
      const pinned = await analyze(downloaded, true)
      if (pinned.ok) return { result: pinned.result, method: "trace", prestateSkipped: null, pinnedError: null }
      pinnedError = pinned.message
      if (pinned.kind === "too_large") throw traceTooLarge(`RPC error: ${pinned.message}`)
      // Back from the worker unless it timed out or crashed.
      bytes = pinned.bytes
      if (!bytes) failed = pinned
    }
    // The prestate form, when the call has one, stands in as it did before reads were pinned.
    const fallback = await pre()
    if (fallback.result) return { result: fallback.result, method: "prestate", prestateSkipped: null, pinnedError }
    if (!bytes) {
      // A crashed worker took the trace with it; fetch it again if there's time. A timed-out one used the time up.
      if (failed?.kind === "timeout" || deadline - Date.now() < MIN_TRACE_WORK_MS) throw outcomeError(failed!)
      bytes = await fetchTrace(url, txHash, deadline - Date.now() - MIN_ANALYSIS_MS)
    }
    // A pinned run that failed late may have left no time to check the reads.
    if (deadline - Date.now() < MIN_ANALYSIS_MS) throw new AnalyzerError(504, "Analyzing this transaction took too long.")
    const checked = await analyze(bytes, false)
    if (checked.ok) return { result: checked.result, method: "trace", prestateSkipped: fallback.skipped, pinnedError }
    throw checked.kind === "too_large" ? traceTooLarge(`RPC error: ${checked.message}`) : outcomeError(checked)
  })
}

function outcomeError(outcome: { kind: keyof typeof OUTCOME_STATUS | "too_large"; message: string }): AnalyzerError {
  if (outcome.kind === "too_large") return traceTooLarge(`RPC error: ${outcome.message}`)
  if (outcome.kind === "crashed") console.error("analyzer worker crashed", outcome.message)
  return new AnalyzerError(OUTCOME_STATUS[outcome.kind], outcome.kind === "crashed" ? "Analysis failed unexpectedly" : outcome.message)
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
