import "server-only"
import { NETWORKS } from "@/lib/networks"

export const DEFAULT_ESTIMATOR_ADDRESS = "0xd682Fe2ee8bdd59fdcCc5a4962FD98c20Ef47290"

const RPC_URLS: Record<string, string | undefined> = {
  ethereum: process.env.RPC_ETHEREUM,
  sepolia: process.env.RPC_SEPOLIA,
}

// The route has 60s in all; the struct-log trace gets whatever its deadline leaves.
const RECEIPT_TIMEOUT_MS = 8_000
const PRESTATE_TIMEOUT_MS = 6_000
// An analysis holds the trace's bytes and about 1.4x their size in wasm memory. At 300MB, production
// peaked at about 130MB + 5.3x the trace against 4.5x expected; scaled the same way, a 500MB trace,
// one in flight per instance, peaks near 1.55GB of a Hobby function's 2GB.
const MAX_TRACE_BYTES = 500_000_000
// The prestate tracers grow with the storage a call touches, not its steps; anything past this
// belongs on the struct-log path's cap and lock.
const MAX_PRESTATE_BYTES = 20_000_000

/** A failure the page can show as-is. */
export class AnalyzerError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message)
  }
}

const TRACE_TOO_LARGE = "trace_too_large"

/** `cause` is logged so a provider's response cap can be told apart from our own when tuning either. */
export function traceTooLarge(cause: string): AnalyzerError {
  console.warn("analyzer trace too large:", cause)
  return new AnalyzerError(413, "This transaction's trace is too large to analyze here.", TRACE_TOO_LARGE)
}

export function rpcUrlFor(network: string): string {
  const url = RPC_URLS[network]
  if (!url) throw new AnalyzerError(400, `RPC not configured for network: ${network}`)
  return url
}

async function rpc(url: string, method: string, params: unknown[], timeoutMs: number): Promise<Response> {
  let resp: Response
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") {
      throw new AnalyzerError(504, "The RPC node took too long to respond. Try again.")
    }
    throw new AnalyzerError(502, "Upstream RPC request failed")
  }
  if (resp.status === 413) throw traceTooLarge("RPC returned HTTP 413")
  if (!resp.ok) throw new AnalyzerError(502, `Upstream RPC returned HTTP ${resp.status}`)
  return resp
}

export type TransactionInfo = {
  blockNumber: bigint
  from: string
  // The called contract, or the deployed one for a creation; used for re-entry detection.
  to: string | null
  gasUsed: number
  effectiveGasPrice: bigint
  // Wei sent with the call. The analysis replays it, since contracts that check or forward
  // msg.value revert without it.
  value: bigint
  // Seconds; callees replayed over the prestate may check block.timestamp.
  blockTimestamp: bigint
  // The network's chain, checked against the transaction's own chain id when it has one (pre-EIP-155 legacy
  // transactions don't); callees replayed over the prestate may check block.chainid.
  chainId: bigint
}

/** The chain id of a configured network, from lib/networks. */
export function chainIdFor(network: string): bigint {
  const chainId = NETWORKS.find((n) => n.id === network)?.chainId
  if (chainId === undefined) throw new AnalyzerError(400, `Unknown network: ${network}`)
  return chainId
}

/**
 * `chainId` is the network's. A transaction that names another chain is refused, as the RPC is on the wrong one; a
 * pre-EIP-155 legacy transaction names none, so it is taken on trust.
 */
export async function fetchTransactionInfo(url: string, txHash: string, chainId: bigint): Promise<TransactionInfo> {
  // Receipts carry no value, so the transaction is fetched alongside.
  const [receipt, tx] = await Promise.all([
    rpcResult(url, "eth_getTransactionReceipt", [txHash]),
    rpcResult(url, "eth_getTransactionByHash", [txHash]),
  ])
  if (!receipt || !tx) throw new AnalyzerError(404, "Transaction not found")
  const txChainId = chainIdOf(tx.chainId)
  if (txChainId !== null && txChainId !== chainId) {
    throw new AnalyzerError(502, `The RPC returned a transaction on chain ${txChainId}, not chain ${chainId}`)
  }
  const block = await rpcResult(url, "eth_getBlockByHash", [receipt.blockHash, false])
  if (!block) throw new AnalyzerError(404, "Transaction not found")
  return {
    blockNumber: BigInt(receipt.blockNumber),
    from: receipt.from,
    to: receipt.to ?? receipt.contractAddress ?? null,
    gasUsed: Number(receipt.gasUsed),
    effectiveGasPrice: BigInt(receipt.effectiveGasPrice ?? 0),
    value: BigInt(tx.value ?? 0),
    blockTimestamp: BigInt(block.timestamp),
    chainId,
  }
}

/** A transaction's chain id as the RPC gave it (hex, or a number from a non-standard node), or null for none or 0. */
function chainIdOf(value: unknown): bigint | null {
  if (value === null || value === undefined) return null
  let id: bigint
  try {
    id = BigInt(String(value))
  } catch {
    throw new AnalyzerError(502, "Unexpected RPC response format")
  }
  return id === 0n ? null : id
}

async function rpcResult(url: string, method: string, params: unknown[]) {
  const json = await (await rpc(url, method, params, RECEIPT_TIMEOUT_MS)).json()
  if (json.error) throw new AnalyzerError(502, `RPC error: ${json.error.message || JSON.stringify(json.error)}`)
  return json.result
}

export type PrestateTraces = { diff: string; frame: string }

const PRESTATE_DIFF = { tracer: "prestateTracer", tracerConfig: { diffMode: true } }

/** The prestateTracer diff and callTracer frame, as JSON for analyze_prestate. */
export async function fetchPrestateTraces(url: string, txHash: string): Promise<PrestateTraces> {
  const [diff, frame] = await Promise.all([
    tracerResult(url, txHash, PRESTATE_DIFF),
    tracerResult(url, txHash, { tracer: "callTracer", tracerConfig: { withLog: true } }),
  ])
  return { diff, frame }
}

/** The prestateTracer diff alone, for an analysis that takes everything else from the struct-log trace. */
export function fetchPrestateDiff(url: string, txHash: string): Promise<string> {
  return tracerResult(url, txHash, PRESTATE_DIFF)
}

/**
 * The prestateTracer's default mode: every touched account's code, balance, nonce and slots before
 * the transaction, so the analysis can run the contracts it calls rather than take their gas from the trace.
 */
export function fetchPrestate(url: string, txHash: string): Promise<string> {
  return tracerResult(url, txHash, { tracer: "prestateTracer" })
}

async function tracerResult(url: string, txHash: string, config: object): Promise<string> {
  const resp = await rpc(url, "debug_traceTransaction", [txHash, config], PRESTATE_TIMEOUT_MS)
  const json = JSON.parse(new TextDecoder().decode(await readCapped(resp, MAX_PRESTATE_BYTES)))
  if (json.error) throw new AnalyzerError(502, `RPC error: ${json.error.message || JSON.stringify(json.error)}`)
  if (!json.result) throw new AnalyzerError(502, "Unexpected RPC response format")
  return JSON.stringify(json.result)
}

/** The raw debug_traceTransaction response, undecoded: it can run past 100MB, and the worker decodes it. */
export async function fetchTrace(url: string, txHash: string, timeoutMs: number): Promise<Uint8Array> {
  const resp = await rpc(url, "debug_traceTransaction", [txHash, { enableMemory: true }], timeoutMs)
  return readCapped(resp, MAX_TRACE_BYTES)
}

async function readCapped(resp: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(resp.headers.get("content-length")) || 0
  if (declared > maxBytes) {
    await resp.body?.cancel()
    throw traceTooLarge(`content-length ${declared} is over our ${maxBytes}-byte cap`)
  }
  if (!resp.body) return new Uint8Array()
  const reader = resp.body.getReader()
  // With a declared length the bytes land in one buffer as they arrive, rather than being held twice
  // while chunks are joined.
  let buffer = declared > 0 ? new Uint8Array(declared) : null
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (size + value.byteLength > maxBytes) {
        await reader.cancel()
        throw traceTooLarge(`body passed our ${maxBytes}-byte cap`)
      }
      if (buffer && size + value.byteLength <= buffer.byteLength) buffer.set(value, size)
      else {
        if (buffer) chunks.push(buffer.subarray(0, size))
        buffer = null
        chunks.push(value)
      }
      size += value.byteLength
    }
  } catch (e) {
    if (e instanceof AnalyzerError) throw e
    if (e instanceof Error && e.name === "TimeoutError") {
      throw new AnalyzerError(504, "The RPC node took too long to respond. Try again.")
    }
    throw new AnalyzerError(502, "Upstream RPC request failed")
  }
  if (buffer) return size === buffer.byteLength ? buffer : buffer.slice(0, size)
  // Not Buffer.concat: a small result can share Node's buffer pool, which must not be transferred.
  const joined = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return joined
}
