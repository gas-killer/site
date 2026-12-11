import { DynamicCodeBlock } from "fumadocs-ui/components/dynamic-codeblock"
import { Tab, Tabs } from "fumadocs-ui/components/tabs"
import recorded from "@/content/api-recordings.json"
import spec from "@/openapi.json"
import { ETHERSCAN } from "@/lib/life/config"

type Recording = (typeof recorded.recordings)[number]

/**
 * The real responses `scripts/capture-api.mjs` recorded from the router, for the API page of one operation.
 * Generated API pages are named after their operationId, so that's how a page finds its endpoint.
 */
function recordingsFor(operationId: string): Recording[] {
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item as Record<string, { operationId?: string }>)) {
      if (op.operationId !== operationId) continue
      return recorded.recordings.filter(
        (r) => r.operation.path === path && r.operation.method.toLowerCase() === method,
      )
    }
  }
  return []
}

// Pretty JSON, but a short array of numbers (call_data's bytes) stays on one line instead of one per line.
function json(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/\[\s+(-?\d+(?:,\s+-?\d+)*)\s+\]/g, (_, nums: string) =>
    `[${nums.split(/,\s+/).join(", ")}]`,
  )
}

function request(r: Recording): string {
  const lines = [`${r.request.method} ${r.request.path}`]
  for (const [name, value] of Object.entries(r.request.headers)) lines.push(`${name}: ${value}`)
  const body = "body" in r.request ? `\n\n${json(r.request.body)}` : ""
  return lines.join("\n") + body
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })

function statusClass(status: number) {
  if (status < 300) return "border-emerald-500/40 text-emerald-400"
  if (status < 500) return "border-amber-500/40 text-amber-400"
  return "border-red-500/40 text-red-400"
}

export function RecordedResponses({ operationId }: { operationId: string }) {
  const recordings = recordingsFor(operationId)
  if (recordings.length === 0) return null
  const { settlement } = recorded

  return (
    <section className="not-prose mt-12 space-y-6" aria-labelledby="recorded-responses">
      <div className="space-y-2">
        <h2 id="recorded-responses" className="text-xl font-semibold">
          Recorded responses
        </h2>
        <p className="text-sm text-fd-muted-foreground">
          Real requests to the router on {day(recorded.capturedAt)}, before it went dormant: the quickstart&apos;s{" "}
          <code>sum([1,2,3])</code> task on the demo target, which settled on Sepolia in{" "}
          <a className="underline underline-offset-4" href={`${ETHERSCAN}/tx/${settlement.hash}`} target="_blank" rel="noopener">
            {settlement.hash.slice(0, 10)}…
          </a>{" "}
          for {settlement.gasUsed.toLocaleString("en-US")} gas. In the requests, <code>gk_…</code> stands in for the API key that was used.
        </p>
      </div>
      {recordings.map((r) => (
        <div key={r.id} className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-md border px-1.5 font-mono text-xs ${statusClass(r.response.status)}`}>
              {r.response.status}
            </span>
            <span className="font-medium">{r.title}</span>
          </div>
          {"note" in r && r.note ? <p className="text-sm text-fd-muted-foreground">{r.note}</p> : null}
          <Tabs items={["Response", "Request"]}>
            <Tab value="Response">
              <DynamicCodeBlock lang="json" code={json(r.response.body)} />
            </Tab>
            <Tab value="Request">
              <DynamicCodeBlock lang="http" code={request(r)} />
            </Tab>
          </Tabs>
        </div>
      ))}
    </section>
  )
}
