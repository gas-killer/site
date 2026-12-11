"use client"

import { useEffect, useState, type ReactNode } from "react"
import { createPublicClient, http } from "viem"
import { mainnet } from "viem/chains"
import { population, SIZE, unpack } from "@/lib/life/board"
import { BLOCK_GAS_LIMIT, ETHERSCAN, LIFE_ADDRESS, NAIVE_GAS, TX_GAS_CAP, type Generations } from "@/lib/life/config"
import snapshot from "@/lib/life/snapshot.json"

// The demo is archived: the board and its runs are frozen in lib/life/snapshot.json (scripts/snapshot-life.mjs),
// so nothing here reads Sepolia. Only today's mainnet gas price and ETH price are fetched, for the cost comparison.
const mainnetClient = createPublicClient({ chain: mainnet, transport: http("https://ethereum-rpc.publicnode.com") })

const cells = unpack(snapshot.board.map(BigInt))
const live = population(cells)
const runs = snapshot.runs.map((r) => ({ ...r, gasUsed: Number(r.gasUsed), timestamp: Number(r.timestamp) }))
const lastGkGas = runs[0]?.gasUsed
const liveCells = Array.from(cells.entries()).filter(([, alive]) => alive).map(([i]) => ({ x: i % SIZE, y: Math.floor(i / SIZE) }))

/**
 * The frozen board as an SVG, so it renders without JavaScript: one tile pattern for the dead cells and a
 * square per live one, in lib/life/board.ts's colours and 10-unit cells.
 */
function Board() {
  return (
    <svg className="board" viewBox={`0 0 ${SIZE * 10} ${SIZE * 10}`} role="img" aria-label="Game of Life board, 64 by 64 cells">
      <defs>
        <pattern id="life-dead" width="10" height="10" patternUnits="userSpaceOnUse">
          <rect width="10" height="10" fill="#17171c" />
          <rect x="1" y="1" width="8" height="8" fill="#0d0d10" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#life-dead)" />
      {liveCells.map(({ x, y }) => (
        <rect key={`${x},${y}`} x={x * 10 + 1} y={y * 10 + 1} width="8" height="8" fill="#34d399" />
      ))}
    </svg>
  )
}

const fmt = (n: number | bigint | string) => Number(n).toLocaleString("en-US")
const pct = (n: number) => (n < 1 ? n.toFixed(2) : n.toFixed(1)) + "%"
// UTC, so the server render and the browser agree.
const day = (ts: number) =>
  new Date(ts * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })

export function LifeArchive({ how }: { how: ReactNode }) {
  const [compareGens, setCompareGens] = useState<Generations>(1)
  const [prices, setPrices] = useState<{ gasWei?: bigint; ethUsd?: number }>({})

  useEffect(() => {
    ;(async () => {
      const gasWei = await mainnetClient.getGasPrice().catch(() => undefined)
      const ethUsd = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot")
        .then(async (r) => Number(((await r.json()) as { data: { amount: string } }).data.amount) || undefined)
        .catch(() => undefined)
      setPrices({ gasWei, ethUsd })
    })()
  }, [])

  const naive = NAIVE_GAS[compareGens]
  const naivePct = (naive / TX_GAS_CAP) * 100
  const overCap = naive > TX_GAS_CAP
  const gkPct = lastGkGas ? (lastGkGas / TX_GAS_CAP) * 100 : undefined
  const cost = (gas: number) => {
    if (!prices.gasWei) return "—"
    const eth = (Number(prices.gasWei) * gas) / 1e18
    return prices.ethUsd ? `$${(eth * prices.ethUsd).toFixed(eth * prices.ethUsd < 1 ? 3 : 2)}` : `${eth.toFixed(5)} ETH`
  }
  const first = runs.at(-1)
  const last = runs[0]

  return (
    <>
      <section className="stage">
        <div className="board-card card">
          <div className="board-head">
            <span className="label">Final generation</span>
            <span className="gen">{fmt(snapshot.generation)}</span>
            <span className="live">{`${fmt(live)} live cells`}</span>
          </div>
          <Board />
          <ul className="legend" aria-label="Legend">
            <li><span className="sw alive" />Alive</li>
            <li><span className="sw dead" />Dead</li>
            <li className="legend-note">The board as the last run left it</li>
          </ul>
        </div>

        <div className="side">
          <div className="card run-card">
            <span className="label">Archived</span>
            <p className="archive-note">
              This demo is closed while the Gas Killer network is dormant, so new generations can't be run.
              {first && last && (
                <>
                  {" "}From {day(first.timestamp)} to {day(last.timestamp)}, visitors ran {fmt(runs.length)} settlements
                  that took the board to generation {fmt(snapshot.generation)}. Each one is still on Sepolia.
                </>
              )}
            </p>
            <a className="link" href={`${ETHERSCAN}/address/${LIFE_ADDRESS}`} target="_blank" rel="noopener">
              The contract on Etherscan ↗
            </a>
          </div>

          {last && (
            <div className="card result-card">
              <span className="label">Last run</span>
              <div className="result-gas">
                {fmt(last.gasUsed)} <small>gas</small>
              </div>
              <p className="result-note">
                Generation {fmt(last.gen)}, settled {day(last.timestamp)}. A normal transaction would have used ~
                {fmt(NAIVE_GAS[Number(last.steps) === 2 ? 2 : 1])} gas.
              </p>
              <a className="link" href={`${ETHERSCAN}/tx/${last.hash}`} target="_blank" rel="noopener">
                View on Etherscan ↗
              </a>
            </div>
          )}
        </div>
      </section>

      <section className="compare card">
        <div className="compare-head">
          <h2>Same transaction, two ways</h2>
          <div className="seg" role="group" aria-label="Generations to compare">
            {([1, 2] as const).map((gens) => (
              <button key={gens} type="button" aria-pressed={compareGens === gens} onClick={() => setCompareGens(gens)}>
                {gens} generation{gens === 1 ? "" : "s"}
              </button>
            ))}
          </div>
        </div>
        <p className="sub">Bars are scaled to the per-transaction gas cap (16,777,216 gas, EIP-7825), shown as the red line.</p>
        <div className="bar-row">
          <div className="bar-label">
            <span>Normal transaction</span>
            <span className="num">{fmt(naive)}</span>
          </div>
          <div className="bar">
            <div className={`fill naive${overCap ? " over" : ""}`} style={{ width: `${Math.min(naivePct, 100)}%` }} />
            <div className="cap-mark" />
          </div>
          <p className="bar-note">
            {overCap
              ? `${pct(naivePct)} of the per-transaction cap. No single Ethereum transaction can hold this, so it can't be run the normal way at all.`
              : `${pct(naivePct)} of the per-transaction cap and ${pct((naive / BLOCK_GAS_LIMIT) * 100)} of a whole Sepolia block. It only just fits.`}
          </p>
        </div>
        <div className="bar-row">
          <div className="bar-label">
            <span>With Gas Killer</span>
            <span className="num">{lastGkGas ? fmt(lastGkGas) : "—"}</span>
          </div>
          <div className="bar">
            <div className="fill gk" style={{ width: gkPct ? `${Math.max(gkPct, 0.4)}%` : 0 }} />
            <div className="cap-mark" />
          </div>
          <p className="bar-note">
            {gkPct &&
              `${pct(gkPct)} of the cap (the last real settlement). It cost about the same for one generation or two, because the board is still 16 storage words.`}
          </p>
        </div>
        <div className="stats">
          <div>
            <span className="stat">{lastGkGas ? `${Math.round(naive / lastGkGas)}×` : "—"}</span>
            <span className="stat-label">less gas</span>
          </div>
          <div>
            <span className="stat">{cost(naive)}</span>
            <span className="stat-label">
              {overCap ? "normal tx at today's mainnet gas price, if one could hold it" : "normal tx at today's mainnet gas price"}
            </span>
          </div>
          <div>
            <span className="stat">{lastGkGas ? cost(lastGkGas) : "—"}</span>
            <span className="stat-label">with Gas Killer at the same price</span>
          </div>
        </div>
      </section>

      {how}

      <section className="recent card">
        <h2>Every generation</h2>
        <table>
          <thead>
            <tr><th>Gen</th><th>Steps</th><th>Gas used</th><th>Date</th><th>Transaction</th></tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.hash}>
                <td className="num">{fmt(r.gen)}</td>
                <td className="num">+{r.steps}</td>
                <td className="num">{fmt(r.gasUsed)}</td>
                <td className="muted">{day(r.timestamp)}</td>
                <td>
                  <a className="link mono" href={`${ETHERSCAN}/tx/${r.hash}`} target="_blank" rel="noopener">
                    {r.hash.slice(0, 10)}…{r.hash.slice(-6)} ↗
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  )
}
