"use client"

import Link from "next/link"
import { useRef, useState } from "react"
import { ArrowRight, ExternalLink, Info, TriangleAlert } from "lucide-react"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { formatGas, formatNative, gasKillerEstimate, mostGasInCallees, savedPercent } from "@/lib/analyzer-utils"
import { NETWORKS, ranUnderGlamsterdam } from "@/lib/networks"
import type { AnalyzeResponse, FrameTreeAnalysis } from "@/lib/wasm/analyzer"
import {
  AddressLink,
  NestedSettlementPicker,
  NestedSettlementStatus,
  NestedSettlementSummary,
  useNestedSettlement,
} from "./nested-settlement"
import { ShareButton } from "./share-button"

export function AnalysisResults({
  response,
  owned,
  initialNested,
  signedIn = true,
}: {
  response: AnalyzeResponse
  owned: string[]
  // A nested estimate already run, as an example carries, rather than one to fetch.
  initialNested?: { analysis: FrameTreeAnalysis; owned: string[] }
  signedIn?: boolean
}) {
  const { result, tx, usdPrice } = response
  const network = NETWORKS.find((n) => n.id === tx.network)
  const { callees } = response
  const target = tx.to?.toLowerCase()
  const inTrace = new Set(callees?.map((c) => c.address))
  // The target settles through Gas Killer regardless, so listing it is no mistake worth flagging. Without a
  // call tree there's no telling what the transaction calls, so the nested analysis sorts it out instead.
  const notInTrace = callees ? owned.filter((a) => !inTrace.has(a) && a !== target) : []
  const nested = useNestedSettlement(
    response,
    owned.filter((a) => (callees ? inTrace.has(a) : a !== target)),
    initialNested,
  )
  const nestedAnalysis = nested.showNested ? nested.estimate?.analysis : undefined

  const original = tx.gasUsed
  const estimate = gasKillerEstimate(result, nestedAnalysis)
  const saved = original - estimate
  const percent = savedPercent(original, estimate)
  const share = nestedAnalysis ? nested.estimate?.share : response.share
  const scale = Math.max(original, estimate)
  const calleesDominate = mostGasInCallees(result.native_call_gas, original)
  const glamsterdam = ranUnderGlamsterdam(network, tx.blockNumber)
  const hasNotes =
    (!nestedAnalysis && (response.method === "prestate" || result.is_heuristic || result.reentered)) ||
    glamsterdam ||
    notInTrace.length > 0

  return (
    <div className="space-y-5">
      <Card className="border-white/10 bg-zinc-950 text-zinc-200 overflow-hidden">
        <CardHeader className="pb-2">
          <TransactionSummary response={response} />
        </CardHeader>
        <CardContent className="space-y-8">
          {result.pin_all_reads && <HypotheticalNotice checkedReads={result.checked_reads?.length ?? 0} />}
          {saved > 0 ? (
            <div className="space-y-2 pt-4">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="text-5xl md:text-6xl font-display font-bold text-white">{formatGas(saved)}</span>
                <span className="text-lg text-zinc-400">
                  gas saved · <span className="text-emerald-300">{Math.round(percent)}% less</span>
                </span>
                {share && (
                  <span className="sm:ml-auto self-center">
                    <ShareButton token={share} percent={percent} />
                  </span>
                )}
              </div>
              <p className="text-sm text-zinc-400">
                <CostLine gas={saved} gasPrice={tx.effectiveGasPrice} usdPrice={usdPrice} symbol={network?.nativeSymbol} />{" "}
                saved on this transaction.
              </p>
            </div>
          ) : nestedAnalysis ? (
            <div className="space-y-2 pt-4">
              <p className="text-3xl font-display font-bold text-white">Still no savings</p>
              <p className="text-sm text-zinc-400 max-w-2xl leading-relaxed">
                {saved < 0 && `Even with these contracts nested, Gas Killer would add ${formatGas(-saved)} gas here. `}
                What they would save doesn&apos;t cover verifying and applying the result.
              </p>
            </div>
          ) : (
            <div className="space-y-2 pt-4">
              <p className="text-3xl font-display font-bold text-white">No savings on this transaction</p>
              <p className="text-sm text-zinc-400 max-w-2xl leading-relaxed">
                {saved < 0 && `Gas Killer would add ${formatGas(-saved)} gas here. `}
                {calleesDominate ? (
                  <>
                    {formatGas(result.native_call_gas)} of this transaction&apos;s gas (
                    {Math.round((result.native_call_gas / original) * 100)}%) is spent inside other contracts it calls.
                    Gas Killer only saves gas in contracts that integrate it, so it runs those calls as they are when it
                    settles, and what&apos;s left to save doesn&apos;t cover verifying and applying the result.
                    {(callees?.length ?? 0) > 0 &&
                      " If you control those contracts, see what settling them too would save below."}
                  </>
                ) : (
                  <>
                    Verifying its result costs at least as much as the transaction spends on computation. Gas Killer
                    pays off on transactions that do heavy onchain computation relative to the state they change.
                  </>
                )}
              </p>
              <p className="text-sm text-zinc-300">Try another transaction to see where it saves gas.</p>
            </div>
          )}

          <div className="space-y-4">
            <GasBar label="Original" gas={original} scale={scale} className="bg-zinc-500" />
            <GasBar
              label="With Gas Killer"
              gas={estimate}
              scale={scale}
              className={saved > 0 ? "bg-emerald-400" : "bg-rose-400"}
              estimated
            />
            {nested.estimate && (
              <label className="flex w-fit items-center gap-3 pt-2 text-sm text-zinc-300">
                <Switch checked={nested.showNested} onCheckedChange={nested.setShowNested} />
                Nested settlement
              </label>
            )}
          </div>

          {nestedAnalysis && nested.estimate ? (
            <NestedSettlementSummary response={response} owned={nested.estimate.owned} analysis={nestedAnalysis} />
          ) : callees === null ? (
            <NestedSettlementStatus running={nested.running} error={nested.error} />
          ) : (
            callees.length > 0 && (
              <NestedSettlementPicker
                response={response}
                nested={nested}
                defaultOpen={nested.owned.length > 0}
                signedIn={signedIn}
              />
            )
          )}

          {hasNotes && (
            <ul className="space-y-2 border-t border-white/10 pt-5 text-sm text-zinc-400">
              {!nestedAnalysis && response.method === "prestate" && (
                <li className="flex gap-2">
                  <Info className="mt-0.5 size-4 shrink-0 text-zinc-500" aria-hidden />
                  Estimated from the storage this transaction changed rather than a full replay, so repeated
                  writes to the same slot count once.
                </li>
              )}
              {!nestedAnalysis && result.is_heuristic && (
                <li className="flex gap-2">
                  <Info className="mt-0.5 size-4 shrink-0 text-zinc-500" aria-hidden />
                  The full EVM simulation couldn&apos;t run on this transaction, so the Gas Killer figure comes from a
                  heuristic and may be less accurate.
                </li>
              )}
              {glamsterdam && (
                <li className="flex gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-400" aria-hidden />
                  This transaction ran under the Glamsterdam upgrade, which the analyzer doesn&apos;t support yet. The
                  Gas Killer figure uses the previous upgrade&apos;s gas rules while the original uses Glamsterdam&apos;s,
                  so the savings may be slightly off.
                </li>
              )}
              {!nestedAnalysis && result.reentered && (
                <li className="flex gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-400" aria-hidden />
                  A contract called by this transaction calls back into it. That callback&apos;s gas is counted
                  as external, so the Gas Killer figure may be on the high side.
                </li>
              )}
              {notInTrace.length > 0 && (
                <li className="flex gap-2">
                  <Info className="mt-0.5 size-4 shrink-0 text-zinc-500" aria-hidden />
                  <span>
                    {notInTrace.map((address, i) => (
                      <span key={address}>
                        {i > 0 && ", "}
                        <AddressLink address={address} explorer={network?.explorer} />
                      </span>
                    ))}{" "}
                    {notInTrace.length === 1 ? "isn't" : "aren't"} part of this trace, so{" "}
                    {notInTrace.length === 1 ? "it was" : "they were"} left out.
                  </span>
                </li>
              )}
            </ul>
          )}
        </CardContent>
      </Card>

      {saved > 0 && <IntegrateCallToAction />}

      <DeveloperDetails response={response} nestedAnalysis={nestedAnalysis} />
    </div>
  )
}

/** A run that pinned every read (pinAllReads): what Gas Killer could save, not what it settles for today. */
export function HypotheticalNotice({ checkedReads = 0 }: { checkedReads?: number }) {
  return (
    <div className="mt-4 flex gap-3 rounded-lg border border-amber-400/30 bg-amber-950/30 p-4 text-sm leading-relaxed text-amber-100/90">
      <Info className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden />
      <p>
        <span className="font-semibold text-amber-100">Hypothetical saving.</span> This figure assumes the prices,
        balances and other state the transaction reads from other contracts don&apos;t change before it settles.
        Gas Killer checks those reads at settlement today, so it can&apos;t settle this transaction at this cost yet.
        {checkedReads > 0 &&
          ` ${checkedReads} ${checkedReads === 1 ? "read" : "reads"} couldn't be pinned and ${checkedReads === 1 ? "is" : "are"} still checked in the figure.`}
      </p>
    </div>
  )
}

function IntegrateCallToAction() {
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-emerald-400/20 bg-emerald-950/30 p-6 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1">
        <p className="font-semibold text-white">Start saving gas on transactions like this one.</p>
        <p className="text-sm text-zinc-400">The quickstart walks you through integrating Gas Killer into your contract.</p>
      </div>
      <Link
        href="/docs/quickstart"
        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-black transition-colors hover:bg-zinc-200"
      >
        Read the integration guide
        <ArrowRight className="size-4" aria-hidden />
      </Link>
    </div>
  )
}

function TransactionSummary({ response: { tx } }: { response: AnalyzeResponse }) {
  const network = NETWORKS.find((n) => n.id === tx.network)
  const explorer = network?.explorer
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-zinc-400">
        <span className="text-white font-medium">{network?.name ?? tx.network}</span>
        <span aria-hidden>·</span>
        <span>Block {BigInt(tx.blockNumber).toLocaleString()}</span>
        <span aria-hidden>·</span>
        <ExplorerLink href={explorer && `${explorer}/tx/${tx.hash}`} label={shorten(tx.hash)} title={tx.hash} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-500">
        <span>From</span>
        <ExplorerLink href={explorer && `${explorer}/address/${tx.from}`} label={shorten(tx.from)} title={tx.from} />
        {tx.to && (
          <>
            <ArrowRight className="size-3.5" aria-label="to" />
            <ExplorerLink href={explorer && `${explorer}/address/${tx.to}`} label={shorten(tx.to)} title={tx.to} />
          </>
        )}
      </div>
    </div>
  )
}

function ExplorerLink({ href, label, title }: { href?: string; label: string; title: string }) {
  if (!href) return <span className="font-mono text-zinc-300" title={title}>{label}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title}
      className="inline-flex items-center gap-1 font-mono text-zinc-300 underline-offset-4 hover:text-white hover:underline"
    >
      {label}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  )
}

export function GasBar({
  label,
  gas,
  scale,
  className,
  estimated,
}: {
  label: string
  gas: number
  scale: number
  className: string
  estimated?: boolean
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="text-zinc-400">{label}</span>
        <span className="font-mono text-white">
          {formatGas(gas)} <span className="font-sans text-zinc-500">{estimated ? "gas (estimated)" : "gas"}</span>
        </span>
      </div>
      <div className="h-3 rounded-full bg-white/5">
        <div className={`h-full rounded-full ${className}`} style={{ width: `${scale > 0 ? (gas / scale) * 100 : 0}%` }} />
      </div>
    </div>
  )
}

function CostLine({
  gas,
  gasPrice,
  usdPrice,
  symbol,
}: {
  gas: number
  gasPrice: string
  usdPrice: number | null
  symbol?: string
}) {
  const native = Number(BigInt(gas) * BigInt(gasPrice)) / 1e18
  const nativeText = formatNative(gas, gasPrice, symbol)
  if (usdPrice === null) return <span className="text-white">{nativeText}</span>
  const usd = native * usdPrice
  const usdText = usd < 0.01 ? "under $0.01" : usd.toLocaleString(undefined, { style: "currency", currency: "USD" })
  return (
    <>
      <span className="text-white">{nativeText}</span> {`(${usdText} at today's price)`}
    </>
  )
}

function DeveloperDetails({
  response: { result, method, prestateSkipped, tx },
  nestedAnalysis,
}: {
  response: AnalyzeResponse
  nestedAnalysis?: FrameTreeAnalysis
}) {
  const explorer = NETWORKS.find((n) => n.id === tx.network)?.explorer
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle")
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  async function copyEncoded() {
    // Rejects when clipboard permission is denied or the page isn't focused.
    const copied = await navigator.clipboard.writeText(result.encoded_updates).then(
      () => true,
      () => false,
    )
    setCopyStatus(copied ? "copied" : "failed")
    clearTimeout(resetTimer.current)
    resetTimer.current = setTimeout(() => setCopyStatus("idle"), 2000)
  }

  return (
    <Accordion type="single" collapsible className="rounded-xl border border-white/10 bg-zinc-950 px-6">
      <AccordionItem value="dev" className="border-none">
        <AccordionTrigger className="text-sm text-zinc-300 hover:text-white hover:no-underline">
          Developer details
        </AccordionTrigger>
        <AccordionContent className="space-y-5">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="col-span-2 rounded-lg border border-white/10 bg-black/40 p-3">
              <dt className="text-xs uppercase tracking-widest text-zinc-500">Method</dt>
              <dd className="mt-1 text-white">
                {method === "prestate" ? "Storage diff (prestate and call tracers)" : "Full execution trace"}
              </dd>
              {prestateSkipped && <dd className="mt-1 text-xs text-zinc-500 break-words">Storage diff not used: {prestateSkipped}</dd>}
            </div>
            <div className="rounded-lg border border-white/10 bg-black/40 p-3">
              <dt className="text-xs uppercase tracking-widest text-zinc-500">State updates</dt>
              <dd className="mt-1 font-mono text-white">{result.state_update_count}</dd>
            </div>
            <div className="rounded-lg border border-white/10 bg-black/40 p-3">
              <dt className="text-xs uppercase tracking-widest text-zinc-500">Skipped opcodes</dt>
              <dd className="mt-1 font-mono text-white">{result.skipped_opcodes.length}</dd>
            </div>
          </dl>

          {result.skipped_opcodes.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {result.skipped_opcodes.map((op) => (
                <Badge key={op} className="bg-transparent border border-white/15 text-zinc-300 hover:bg-white/5 font-mono">
                  {op}
                </Badge>
              ))}
            </div>
          )}

          {nestedAnalysis && (
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-white">Frames</h4>
              <ul className="space-y-1.5 text-sm">
                {nestedAnalysis.frames.map((frame, i) => (
                  <li key={`${frame.target}-${i}`} className="flex items-center gap-3">
                    <AddressLink address={frame.target} explorer={explorer} />
                    {i === 0 && frame.target.toLowerCase() === tx.to?.toLowerCase() && (
                      <span className="text-xs text-zinc-500">target</span>
                    )}
                    <span className="ml-auto font-mono text-zinc-300">{formatGas(frame.gas)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.encoded_updates && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold text-white">Encoded state updates</h4>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs text-zinc-300 hover:bg-white/10 hover:text-white"
                  onClick={copyEncoded}
                >
                  <span aria-live="polite">
                    {copyStatus === "copied" ? "Copied" : copyStatus === "failed" ? "Couldn't copy" : "Copy"}
                  </span>
                </Button>
              </div>
              <ScrollArea className="h-32 rounded-lg border border-white/10 bg-black p-3">
                <pre className="text-xs text-zinc-300 font-mono break-all whitespace-pre-wrap">{result.encoded_updates}</pre>
              </ScrollArea>
            </div>
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}

function shorten(hex: string): string {
  return hex.length > 12 ? `${hex.slice(0, 6)}…${hex.slice(-4)}` : hex
}
