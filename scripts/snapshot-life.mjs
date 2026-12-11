// Freezes the archived /life demo: reads the OnchainLife board and every GenerationStepped run from Sepolia
// and writes lib/life/snapshot.json, which the page renders instead of reading the chain on each visit.
//
//   node scripts/snapshot-life.mjs            # RPC_SEPOLIA from the shell, else a public RPC
//
// Rerun it only if the board moves again (anyone can still call step() directly, at full gas). The script
// refuses to write a history whose steps don't add up to the board's generation, since that means the RPC
// dropped logs.
import { writeFileSync } from "node:fs"
import { createPublicClient, http, parseAbi } from "viem"
import { sepolia } from "viem/chains"

const ADDRESS = "0x7AAcf40022C51505DcF855565a5828B2607677a1"
const DEPLOY_BLOCK = 12210675n
const CHUNK = 40_000n
const OUT = new URL("../lib/life/snapshot.json", import.meta.url)

const abi = parseAbi([
  "function getBoard() view returns (uint256[16] out)",
  "function generation() view returns (uint256)",
  "event GenerationStepped(uint256 indexed generation, bytes32 boardHash)",
])

const rpc = process.env.RPC_SEPOLIA || "https://sepolia.gateway.tenderly.co"
const client = createPublicClient({ chain: sepolia, transport: http(rpc, { timeout: 30_000, retryCount: 5 }) })

if ((await client.getChainId()) !== sepolia.id) throw new Error("RPC is not on Sepolia")
const block = (await client.getBlockNumber()) - 2n
const [words, generation] = await Promise.all([
  client.readContract({ address: ADDRESS, abi, functionName: "getBoard", blockNumber: block }),
  client.readContract({ address: ADDRESS, abi, functionName: "generation", blockNumber: block }),
])

const logs = []
for (let from = DEPLOY_BLOCK; from <= block; from += CHUNK) {
  const to = from + CHUNK - 1n < block ? from + CHUNK - 1n : block
  logs.push(...(await client.getContractEvents({ address: ADDRESS, abi, eventName: "GenerationStepped", fromBlock: from, toBlock: to })))
}

const runs = []
let prev = 0n
for (const log of logs) {
  const [receipt, b] = await Promise.all([
    client.getTransactionReceipt({ hash: log.transactionHash }),
    client.getBlock({ blockNumber: log.blockNumber }),
  ])
  runs.push({
    gen: log.args.generation.toString(),
    steps: (log.args.generation - prev).toString(),
    hash: log.transactionHash,
    gasUsed: receipt.gasUsed.toString(),
    timestamp: b.timestamp.toString(),
  })
  prev = log.args.generation
}

if (prev !== generation) {
  throw new Error(`runs reach generation ${prev} but the board is at ${generation}: the RPC dropped logs, try another`)
}

const snapshot = {
  block: block.toString(),
  generation: generation.toString(),
  board: words.map((w) => "0x" + w.toString(16).padStart(64, "0")),
  // Newest first, as the page lists them.
  runs: runs.reverse(),
}
writeFileSync(OUT, JSON.stringify(snapshot, null, 2) + "\n")
console.log(`generation ${generation}, ${runs.length} runs, as of block ${block}`)
