import { afterEach, describe, expect, it, vi } from "vitest"
import { AnalyzerError, chainIdFor, fetchTransactionInfo } from "@/lib/analyzer/trace"

const HASH = "0x" + "ab".repeat(32)

/** An RPC that answers the three lookups fetchTransactionInfo makes, with the transaction naming `txChainId`. */
function stubRpc(txChainId: string | number | null | undefined) {
  const results: Record<string, unknown> = {
    eth_getTransactionReceipt: {
      blockNumber: "0x10",
      blockHash: "0x" + "cd".repeat(32),
      from: "0x0000000000000000000000000000000000000001",
      to: "0x0000000000000000000000000000000000000002",
      gasUsed: "0x5208",
      effectiveGasPrice: "0x3b9aca00",
    },
    eth_getTransactionByHash: { value: "0x0", ...(txChainId === undefined ? {} : { chainId: txChainId }) },
    eth_getBlockByHash: { timestamp: "0x64" },
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const { id, method } = JSON.parse(init.body)
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: results[method] ?? null }))
    }),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe("chainIdFor", () => {
  it("gives each configured network's chain id", () => {
    expect(chainIdFor("ethereum")).toBe(1n)
    expect(chainIdFor("sepolia")).toBe(11_155_111n)
  })

  it("refuses a network that isn't configured", () => {
    expect(() => chainIdFor("base")).toThrow(AnalyzerError)
  })
})

describe("fetchTransactionInfo", () => {
  it("carries the network's chain id", async () => {
    stubRpc("0xaa36a7")
    expect((await fetchTransactionInfo("http://rpc", HASH, 11_155_111n)).chainId).toBe(11_155_111n)
  })

  it("accepts a legacy transaction that names no chain", async () => {
    stubRpc(undefined)
    expect((await fetchTransactionInfo("http://rpc", HASH, 11_155_111n)).chainId).toBe(11_155_111n)
  })

  it("accepts a legacy transaction whose chain id is given as null or 0", async () => {
    for (const id of [null, "0x0"]) {
      stubRpc(id)
      expect((await fetchTransactionInfo("http://rpc", HASH, 1n)).chainId).toBe(1n)
    }
  })

  it("reads a chain id a node gives as a number", async () => {
    stubRpc(1)
    await expect(fetchTransactionInfo("http://rpc", HASH, 11_155_111n)).rejects.toMatchObject({ status: 502 })
  })

  it("refuses a transaction from another chain, as the RPC is on the wrong one", async () => {
    stubRpc("0x1")
    await expect(fetchTransactionInfo("http://rpc", HASH, 11_155_111n)).rejects.toMatchObject({ status: 502 })
  })
})
