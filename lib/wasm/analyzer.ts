import "server-only"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Worker } from "node:worker_threads"
import type { Callee } from "@/lib/analyzer/callees"

export interface AnalyzeTraceResult {
  encoded_updates: string
  gas_estimate: number
  is_heuristic: boolean
  state_update_count: number
  skipped_opcodes: string[]
  reentered: boolean
  // Included in gas_estimate unless callees_executed.
  native_call_gas: number
  // The callees ran their own code over the prestate, rather than being charged their trace gas.
  callees_executed: boolean
  // Why that replay failed and the estimate fell back, when it did.
  replay_error: string | null
  signature_verification_gas: number
  // The run pinned every external read by its code (pinAllReads), as the analyze route does whenever the full
  // trace and the callees' replay allow. Absent from results before 0.10.0.
  pin_all_reads?: boolean
  // Reads still checked at settlement, which the pin couldn't cover; empty when every read is pinned.
  checked_reads?: string[]
}

/** What the transaction would cost settled as a nested tree, from analyze_frame_tree_bytes. */
export interface FrameTreeAnalysis {
  // The transaction settled through its target alone, and as a tree with the owned contracts.
  root_only_gas: number
  nested_gas: number
  // Gas inside the calls each settlement still runs natively, in the trace; included in its total
  // unless callees_executed.
  root_only_native_call_gas: number
  nested_native_call_gas: number
  // As for AnalyzeTraceResult, for both settlements together.
  callees_executed: boolean
  replay_error: string | null
  frame_overhead_gas: number
  // Paid once per settlement, in neither total.
  signature_verification_gas: number
  // The root first, in execution order.
  frames: { target: string; caller: string; op_count: number; gas: number }[]
  // Owned contracts that got no frame, and why.
  not_nested: { address: string; reason: string }[]
  skipped_opcodes: string[]
  // Added by the nested route, not the analyzer: the target alone with every read checked (no pinAllReads),
  // from the same trace. Nesting's gain (root_only_gas - nested_gas) applies to it, since the frame tree
  // checks reads too; applied to a pinned estimate, it would count the pinned reads' saving twice.
  checked_alone_gas?: number
}

export interface AnalyzedTransaction {
  hash: string
  network: string
  blockNumber: string
  from: string
  to: string | null
  gasUsed: number
  // Wei, as a decimal string.
  effectiveGasPrice: string
}

export interface AnalyzeResponse {
  result: AnalyzeTraceResult
  // "prestate": from the storage diff and call tree; "trace": from the full struct-log trace.
  method: "prestate" | "trace"
  // Why the prestate path wasn't used, when it wasn't.
  prestateSkipped: string | null
  tx: AnalyzedTransaction
  // The native token's USD price today, or null on a testnet or when it couldn't be fetched.
  usdPrice: number | null
  // Contracts the transaction calls that could settle as nested frames, or null when the call tree couldn't be fetched.
  callees: Callee[] | null
  // A signed link token for these figures, from lib/analyzer/share.
  share: string
}

/** The starting state the analysis runs the transaction's callees over, from fetchPrestate. */
export interface Replay {
  prestate: string
  // Wei.
  gasPrice: bigint
  // Seconds.
  timestamp: bigint
  // The network's chain (checked against the transaction's own chain id when it has one); callees may read it (CHAINID).
  chainId: bigint
}

export interface NestedResponse {
  analysis: FrameTreeAnalysis
  // The share token for the nested figures, when the request carried a valid one for the target alone.
  share?: string
}

// Read by path at runtime, so outputFileTracingIncludes in next.config.mjs ships it.
const WASM_PATH = path.join(process.cwd(), "node_modules/@gas-killer/analyzer-wasm/gas_killer_wasm_bg.wasm")
// Turbopack resolves this at build time and points it at the bundled worker.
const WORKER_PATH = path.join(process.cwd(), "lib/wasm/analyze-worker.mjs")

let compiled: Promise<WebAssembly.Module> | undefined

// `wasmBytes` is the analyzer's wasm memory when it finished, if it got that far.
export type Failure = { ok: false; kind: "rpc" | "too_large" | "analysis" | "timeout" | "crashed"; message: string; wasmBytes?: number }

// `bytes` is the trace, handed back by the worker unless it timed out or crashed, for another analysis of it.
export type AnalysisOutcome = ({ ok: true; result: AnalyzeTraceResult; wasmBytes?: number } | Failure) & { bytes?: Uint8Array }

export type FrameTreeOutcome = ({ ok: true; result: FrameTreeAnalysis; wasmBytes?: number } | Failure) & { bytes?: Uint8Array }

export type PrestateOutcome =
  | { ok: true; eligible: true; result: AnalyzeTraceResult }
  | { ok: true; eligible: false; reason: string }
  | Failure

/**
 * Analyze a raw debug_traceTransaction response in a fresh worker. The main thread stays free for
 * other requests on the instance, a wasm trap can't poison the next run, and the wasm's memory,
 * which never shrinks, goes back with the worker.
 */
export function analyzeTrace(
  bytes: Uint8Array,
  estimatorAddress: string,
  callerAddress: string,
  blockNumber: bigint,
  originAddress: string | null,
  value: bigint,
  // The prestateTracer diff: without it every storage write is priced as one to an empty slot.
  prestateDiff: string | null,
  replay: Replay | null,
  // Pin every external read by its code; needs `replay`.
  pinAllReads: boolean,
  timeoutMs: number,
): Promise<AnalysisOutcome> {
  return runWorker<AnalysisOutcome>(
    {
      mode: "trace",
      bytes,
      estimatorAddress,
      callerAddress,
      blockNumber,
      originAddress,
      value: value.toString(),
      prestateDiff,
      pinAllReads,
      ...replayData(replay),
    },
    // Hands the trace over without a copy; `bytes` is unusable here afterwards.
    [bytes.buffer as ArrayBuffer],
    timeoutMs,
  )
}

/**
 * Price the struct-log trace as a nested settlement rooted at `rootAddress`, as if it and `owned` had
 * integrated the SDK, in a worker for the same reasons as analyzeTrace.
 */
export function analyzeFrameTree(
  bytes: Uint8Array,
  rootAddress: string,
  owned: string[],
  callerAddress: string,
  blockNumber: bigint,
  value: bigint,
  prestateDiff: string | null,
  replay: Replay | null,
  timeoutMs: number,
): Promise<FrameTreeOutcome> {
  return runWorker<FrameTreeOutcome>(
    {
      mode: "frame_tree",
      bytes,
      rootAddress,
      owned,
      callerAddress,
      blockNumber,
      value: value.toString(),
      prestateDiff,
      ...replayData(replay),
    },
    [bytes.buffer as ArrayBuffer],
    timeoutMs,
  )
}

/** Analyze from the prestate diff and call frame, in a worker for the same reasons as analyzeTrace. */
export function analyzePrestate(
  traces: { diff: string; frame: string },
  consumerAddress: string,
  estimatorAddress: string,
  callerAddress: string,
  blockNumber: bigint,
  value: bigint,
  timeoutMs: number,
): Promise<PrestateOutcome> {
  return runWorker<PrestateOutcome>(
    { mode: "prestate", ...traces, consumerAddress, estimatorAddress, callerAddress, blockNumber, value: value.toString() },
    [],
    timeoutMs,
  )
}

function replayData(replay: Replay | null) {
  return replay
    ? { prestate: replay.prestate, gasPrice: replay.gasPrice.toString(), blockTimestamp: replay.timestamp, chainId: replay.chainId }
    : { prestate: null, gasPrice: null, blockTimestamp: null, chainId: null }
}

async function runWorker<T>(data: object, transferList: ArrayBuffer[], timeoutMs: number): Promise<T | Failure> {
  compiled ??= readFile(WASM_PATH).then((buf) => WebAssembly.compile(buf))
  const module = await compiled.catch((e) => {
    compiled = undefined
    throw e
  })

  const worker = new Worker(WORKER_PATH, { workerData: { module, ...data }, transferList })
  return new Promise<T | Failure>((resolve) => {
    const timer = setTimeout(() => {
      resolve({ ok: false, kind: "timeout", message: "Analyzing this transaction took too long." })
      void worker.terminate()
    }, timeoutMs)
    const settle = (outcome: T | Failure) => {
      clearTimeout(timer)
      resolve(outcome)
      void worker.terminate()
    }
    worker.once("message", settle)
    worker.once("error", (e) => settle({ ok: false, kind: "crashed", message: e.message }))
    worker.once("exit", (code) => settle({ ok: false, kind: "crashed", message: `Analyzer exited with code ${code}` }))
  })
}
