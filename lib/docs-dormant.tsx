import type * as PageTree from "fumadocs-core/page-tree"
import { Callout } from "fumadocs-ui/components/callout"
import { Banner } from "fumadocs-ui/components/banner"
import Link from "next/link"
import { source } from "@/lib/source"
import { DORMANT_SINCE, ROUTER_URL, SERVICE_DORMANT } from "@/lib/service-status"

type DocsPage = NonNullable<ReturnType<typeof source.getPage>>

const API_NOTICE =
  "The router is dormant, so this endpoint doesn't respond and the request playground is switched off. The reference stays here to show how the API worked."
const DEFAULT_NOTICE =
  "The router is dormant, so the requests on this page don't get a response. The page stays here as a reference."

/**
 * What a page's dormant notice says, or null when it has none. Every generated API page is dormant, since
 * `npm run generate:api` rewrites their frontmatter; other pages opt in with `dormant` in theirs.
 */
export function dormantNotice(page: DocsPage): string | null {
  if (!SERVICE_DORMANT) return null
  if (page.slugs[0] === "api") return API_NOTICE
  const flag = page.data.dormant
  if (!flag) return null
  return typeof flag === "string" ? flag : DEFAULT_NOTICE
}

/** Across the top of every docs page. */
export function DormantBanner() {
  if (!SERVICE_DORMANT) return null
  return (
    <Banner className="border-b border-amber-500/30 bg-amber-950/60 px-4 text-center text-amber-100">
      {/* The banner is one fixed-height line, so phones get the short version. */}
      <span className="text-xs sm:hidden">Gas Killer is dormant: API requests won&apos;t get a response.</span>
      <span className="hidden sm:inline">
        Gas Killer has been dormant since {DORMANT_SINCE}. The docs stay up for reference, but requests to{" "}
        <code className="text-amber-50">{ROUTER_URL.replace("https://", "")}</code> won&apos;t get a response.{" "}
        <Link href="/docs/contact" className="underline underline-offset-4">
          Get in touch
        </Link>
      </span>
    </Banner>
  )
}

/** At the top of a dormant page's body. */
export function DormantCallout({ notice }: { notice: string }) {
  return (
    <Callout type="warn" title={`Dormant since ${DORMANT_SINCE}`}>
      {notice}
    </Callout>
  )
}

function DormantBadge() {
  return (
    <span className="ms-auto rounded-full border border-amber-500/40 px-1.5 text-[10px] font-medium uppercase tracking-wide text-amber-300">
      dormant
    </span>
  )
}

/**
 * Marks dormant pages in the sidebar. A folder whose pages are all dormant gets one badge on the folder
 * instead of one on each page.
 */
export function markDormant(tree: PageTree.Root): PageTree.Root {
  if (!SERVICE_DORMANT) return tree
  const dormantUrls = new Set(source.getPages().filter((p) => dormantNotice(p) !== null).map((p) => p.url))
  const badge = (name: PageTree.Node["name"]) => (
    <span className="flex w-full items-center gap-2">
      {name}
      <DormantBadge />
    </span>
  )

  const allDormant = (node: PageTree.Node): boolean =>
    node.type === "page"
      ? dormantUrls.has(node.url)
      : node.type === "folder"
        ? (!node.index || dormantUrls.has(node.index.url)) && node.children.length > 0 && node.children.every(allDormant)
        : true

  const mark = (node: PageTree.Node): PageTree.Node => {
    if (node.type === "page") return dormantUrls.has(node.url) ? { ...node, name: badge(node.name) } : node
    if (node.type === "folder") {
      return allDormant(node) ? { ...node, name: badge(node.name) } : { ...node, children: node.children.map(mark) }
    }
    return node
  }

  return { ...tree, children: tree.children.map(mark) }
}
