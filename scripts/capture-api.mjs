// Records real responses from the Gas Killer router, so the API reference can show them after the router is gone.
// It runs the quickstart's own flow (sum([1,2,3]) on the router's published demo target), settles the result on
// Sepolia, and records a few error responses, then writes content/api-recordings.json.
//
//   node --env-file=.env.capture scripts/capture-api.mjs
//
// .env.capture (ignored by git) holds:
//   GK_API_KEY=gk_...        a router API key
//   PRIVATE_KEY=0x...        a Sepolia wallet with a little ETH; it signs and sends the ready payload
//   RPC_SEPOLIA=https://...  optional, else a public RPC
//
// Neither secret is printed or written: recorded requests carry `Bearer gk_…` in place of the key.
import { writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { createPublicClient, createWalletClient, encodeFunctionData, fallback, http, parseAbi } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { sepolia } from "viem/chains"

const ROUTER = "https://testnet.gaskiller.xyz"
const OUT = new URL("../content/api-recordings.json", import.meta.url)
const KEY_PLACEHOLDER = "Bearer gk_…"

const apiKey = process.env.GK_API_KEY
const privateKey = process.env.PRIVATE_KEY
if (!apiKey || !privateKey) throw new Error("Set GK_API_KEY and PRIVATE_KEY in .env.capture")

const account = privateKeyToAccount(privateKey)
// Public RPCs rate-limit eth_sendRawTransaction, so each request falls through to the next one on an error.
// publicnode goes last: its head can lag, and a block_height from before the target's last settlement fails the task.
const rpcs = [process.env.RPC_SEPOLIA, "https://sepolia.gateway.tenderly.co", "https://ethereum-sepolia-rpc.publicnode.com"]
const transport = fallback(rpcs.filter(Boolean).map((url) => http(url, { timeout: 30_000, retryCount: 2 })))
const chain = createPublicClient({ chain: sepolia, transport })
const wallet = createWalletClient({ account, chain: sepolia, transport })

const recordings = []

/** Sends one request and records it. `auth: false` leaves the key off, for the 401 examples. */
async function call({ id, title, note, method, path, body, auth = true }) {
  const headers = { accept: "application/json" }
  if (body !== undefined) headers["content-type"] = "application/json"
  if (auth) headers.authorization = `Bearer ${apiKey}`
  const res = await fetch(ROUTER + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = text
  }
  const kept = {}
  for (const h of ["retry-after", "content-type"]) if (res.headers.get(h)) kept[h] = res.headers.get(h)
  recordings.push({
    id,
    title,
    note,
    operation: { method, path: path.split("?")[0].replace(/\/tasks\/[0-9a-f-]{36}$/, "/tasks/{task_id}") },
    at: new Date().toISOString(),
    request: {
      method,
      path,
      headers: { ...headers, ...(auth && { authorization: KEY_PLACEHOLDER }) },
      ...(body !== undefined && { body }),
    },
    response: { status: res.status, headers: kept, body: json },
  })
  console.log(`${method} ${path} -> ${res.status}`)
  return { status: res.status, body: json }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// --- Metadata -------------------------------------------------------------------------------------------------
const meta = await call({ id: "avs-metadata", title: "AVS metadata", method: "GET", path: "/avs-metadata", auth: false })
const target = meta.body?.contracts?.demoTarget
if (!target) throw new Error("the router published no demo target")

// --- The quickstart's task ------------------------------------------------------------------------------------
const targetAbi = parseAbi(["function stateTransitionCount() view returns (uint256)"])
const transitionIndex = Number(await chain.readContract({ address: target, abi: targetAbi, functionName: "stateTransitionCount" }))
const blockHeight = Number(await chain.getBlockNumber()) - 2
const callData = encodeFunctionData({ abi: parseAbi(["function sum(uint256[] indexes)"]), functionName: "sum", args: [[1n, 2n, 3n]] })
const taskBody = {
  body: {
    target_address: target,
    from_address: account.address,
    call_data: Array.from(Buffer.from(callData.slice(2), "hex")),
    value: "0x0",
    block_height: blockHeight,
    transition_index: transitionIndex,
  },
}

const submitted = await call({
  id: "submit-queued",
  title: "Task accepted",
  note: "sum([1,2,3]) on the public demo target, as in the quickstart, naming the next transition index.",
  method: "POST",
  path: "/tasks",
  body: taskBody,
})
if (submitted.status !== 202) throw new Error(`expected 202, got ${submitted.status}: ${JSON.stringify(submitted.body)}`)
const taskId = submitted.body.task_id

await call({
  id: "submit-deduplicated",
  title: "Repeated submission",
  note: "The same request sent again while the first was in flight: the router answers with the original task.",
  method: "POST",
  path: "/tasks",
  body: taskBody,
})

// --- Polling: the first answer before it's ready, then the ready one -----------------------------------------
let ready
let recordedPending = false
for (const started = Date.now(); Date.now() - started < 180_000; await sleep(3000)) {
  const pending = !recordedPending
  const res = await fetch(`${ROUTER}/tasks/${taskId}`, { headers: { authorization: `Bearer ${apiKey}` } })
  const task = await res.json()
  if (task.status === "ready" || task.status === "failed" || task.status === "expired") {
    ready = await call({
      id: "task-ready",
      title: `Task ${task.status}`,
      note: task.status === "ready" ? "The signed payload, ready to send from your own wallet." : undefined,
      method: "GET",
      path: `/tasks/${taskId}`,
    })
    break
  }
  if (pending) {
    await call({ id: "task-pending", title: `Task ${task.status}`, note: "Polled before the operators had signed.", method: "GET", path: `/tasks/${taskId}` })
    recordedPending = true
  }
}
if (ready?.body?.status !== "ready") throw new Error(`task didn't become ready: ${JSON.stringify(ready?.body)}`)

// --- Settle it ------------------------------------------------------------------------------------------------
const p = ready.body.payload
const hash = await wallet.sendTransaction({
  to: p.to,
  data: p.data,
  value: BigInt(p.value),
  gas: (BigInt(p.estimated_gas) * 13n) / 10n,
})
const receipt = await chain.waitForTransactionReceipt({ hash, timeout: 180_000 })
console.log(`settled ${hash}: ${receipt.status}, ${receipt.gasUsed} gas`)
if (receipt.status !== "success") throw new Error("the settlement reverted")
const settlement = {
  hash,
  blockNumber: Number(receipt.blockNumber),
  gasUsed: Number(receipt.gasUsed),
  from: account.address,
  to: p.to,
}

// --- Listing --------------------------------------------------------------------------------------------------
await call({ id: "list", title: "Your tasks", note: "The three most recent tasks for the key.", method: "GET", path: "/tasks?limit=3" })

// --- Errors ---------------------------------------------------------------------------------------------------
await call({ id: "submit-unauthorized", title: "No API key", method: "POST", path: "/tasks", body: taskBody, auth: false })
await call({
  id: "submit-stale-block",
  title: "Stale block height",
  note: "block_height far behind the chain head.",
  method: "POST",
  path: "/tasks",
  body: { body: { ...taskBody.body, block_height: blockHeight - 50_000, transition_index: "auto" } },
})
await call({
  id: "submit-wrong-type",
  title: "Field of the wrong type",
  note: "call_data sent as a hex string instead of an array of bytes.",
  method: "POST",
  path: "/tasks",
  body: { body: { ...taskBody.body, call_data: callData, transition_index: "auto" } },
})
await call({ id: "task-not-found", title: "Unknown task", method: "GET", path: `/tasks/${randomUUID()}` })
await call({ id: "task-unauthorized", title: "No API key", method: "GET", path: `/tasks/${taskId}`, auth: false })
await call({ id: "list-bad-status", title: "Unknown status filter", method: "GET", path: "/tasks?status=done" })
await call({ id: "list-unauthorized", title: "No API key", method: "GET", path: "/tasks", auth: false })

const out = JSON.stringify({ capturedAt: new Date().toISOString(), router: ROUTER, taskId, settlement, recordings }, null, 2) + "\n"
// A response could echo a secret back; this file gets committed, so nothing is written if one appears.
const lower = out.toLowerCase()
if (lower.includes(apiKey.toLowerCase()) || lower.includes(privateKey.toLowerCase().replace(/^0x/, ""))) {
  throw new Error("a secret appears in the recordings; nothing written")
}
writeFileSync(OUT, out)
console.log(`wrote ${recordings.length} recordings`)
