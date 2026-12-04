/** What the recent-runs table shows: rows, "loading" or "error". */
export type RecentView<T> = T[] | "loading" | "error"

/**
 * Consecutive empty answers, while the board is ahead of them, after which the table stops showing "Loading…"
 * and shows the error instead. The scan stops two blocks short of the head, so a just-settled run is
 * invisible for about 30 seconds; at the page's 20-second poll this allows about a minute.
 */
export const EMPTY_BEHIND_POLLS = 3

/**
 * The table's next state after an answer. `shown` is what the answer gives (rows plus this page's own
 * settled runs), `behind` says the board is ahead of it, and `emptyStreak` counts consecutive empty answers
 * while behind, this one included. An empty answer while behind usually means the scan hasn't seen the runs
 * yet, not that there are none, so the table keeps what it shows (or "Loading…") until the streak runs out.
 */
export function nextRecentView<T>(prev: RecentView<T>, shown: T[], behind: boolean, emptyStreak: number): RecentView<T> {
  if (shown.length > 0 || !behind) return shown
  if (emptyStreak > EMPTY_BEHIND_POLLS) return "error"
  return prev === "error" ? "loading" : prev
}
