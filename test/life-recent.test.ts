import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Each RPC client fetchRecent creates is one of these fakes, in creation order.
type Fake = { logs?: { generation: bigint; block: bigint }[]; fail?: string; receiptsFail?: string }
const rpcs: Fake[] = []
let created = 0

vi.mock("viem", async (importOriginal) => {
  const viem = await importOriginal<typeof import("viem")>()
  return {
    ...viem,
    createPublicClient: () => {
      const i = created++
      const rpc = () => {
        const r = rpcs[i]
        if (r.fail) throw new Error(r.fail)
        return r
      }
      return {
        getChainId: async () => (rpc(), 11155111),
        getBlockNumber: async () => (rpc(), 99_999_999n),
        getContractEvents: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) =>
          (rpc().logs ?? [])
            .filter((l) => l.block >= fromBlock && l.block <= toBlock)
            .map((l) => ({ args: { generation: l.generation }, blockNumber: l.block, transactionHash: `0x${l.block.toString(16).padStart(64, "0")}` })),
        getTransactionReceipt: async () => {
          const r = rpc()
          if (r.receiptsFail) throw new Error(r.receiptsFail)
          return { gasUsed: 21_000n }
        },
        getBlock: async () => ({ timestamp: 1_700_000_000n }),
      }
    },
  }
})

const { LIFE_DEPLOY_BLOCK } = await import("@/lib/life/config")
const { fetchRecent } = await import("@/lib/life/recent")
const RPC_COUNT = created

const set = (...fakes: Fake[]) => {
  rpcs.length = 0
  rpcs.push(...fakes)
}

describe("fetchRecent", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  it("answers complete once an RPC's newest run reaches the board", async () => {
    set(...Array.from({ length: RPC_COUNT }, () => ({ logs: [{ generation: 1n, block: LIFE_DEPLOY_BLOCK + 10n }] })))
    const { rows, complete } = await fetchRecent(1n)
    expect(complete).toBe(true)
    expect(rows.map((r) => r.gen)).toEqual(["1"])
  })

  // The board's first run is still in the newest blocks, which the scan leaves out: every RPC answers, none sees it.
  it("answers an empty, incomplete list when every RPC answered but none has caught up", async () => {
    set(...Array.from({ length: RPC_COUNT }, () => ({ logs: [] })))
    expect(await fetchRecent(1n)).toEqual({ rows: [], complete: false })
  })

  it("answers incomplete with the runs it found when every RPC is behind", async () => {
    set(...Array.from({ length: RPC_COUNT }, () => ({ logs: [{ generation: 1n, block: LIFE_DEPLOY_BLOCK + 10n }] })))
    const { rows, complete } = await fetchRecent(2n)
    expect(complete).toBe(false)
    expect(rows.map((r) => r.gen)).toEqual(["1"])
  })

  // Runs whose receipts can't be read are a failure, not an empty history.
  it("fails when every RPC found runs but couldn't read their receipts", async () => {
    set(
      ...Array.from({ length: RPC_COUNT }, (_, i) => ({
        // A block no other test uses: fetchRecent caches receipts by transaction hash.
        logs: [{ generation: 1n, block: LIFE_DEPLOY_BLOCK + 20n }],
        receiptsFail: `rpc ${i} receipt timeout`,
      })),
    )
    await expect(fetchRecent(1n)).rejects.toThrow(`rpc ${RPC_COUNT - 1} receipt timeout`)
    await expect(fetchRecent(2n)).rejects.toThrow(`rpc ${RPC_COUNT - 1}`)
  })

  it("still fails when no RPC answered at all", async () => {
    set(...Array.from({ length: RPC_COUNT }, (_, i) => ({ fail: `rpc ${i} down` })))
    await expect(fetchRecent(1n)).rejects.toThrow(`rpc ${RPC_COUNT - 1} down`)
  })
})
