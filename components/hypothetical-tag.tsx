import { Info } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Marks a protocol figure measured with every read pinned (`hypothetical` in source.config.ts): what Gas Killer
 * could save if the state the transaction reads didn't change before settlement, not what it saves today.
 */
export function HypotheticalTag({ className }: { className?: string }) {
  return (
    <span
      title="Assumes the prices and balances this transaction reads from other contracts don't change before it settles. Gas Killer checks those reads today."
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-full border border-amber-400/30 bg-amber-950/40 px-2 py-0.5 text-xs text-amber-200",
        className,
      )}
    >
      <Info className="size-3" aria-hidden />
      Hypothetical
    </span>
  )
}
