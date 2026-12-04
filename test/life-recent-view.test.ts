import { describe, expect, it } from "vitest"
import { EMPTY_BEHIND_POLLS, nextRecentView } from "@/lib/life/recent-view"

describe("nextRecentView", () => {
  it("shows the rows of any non-empty answer", () => {
    expect(nextRecentView("loading", [1], true, 0)).toEqual([1])
    expect(nextRecentView("error", [1], false, 0)).toEqual([1])
  })

  it("shows an empty history when the board isn't ahead", () => {
    expect(nextRecentView([1], [], false, 0)).toEqual([])
  })

  it("keeps what it shows, or loads, on an empty answer while behind", () => {
    expect(nextRecentView("loading", [], true, 1)).toBe("loading")
    expect(nextRecentView([1], [], true, 1)).toEqual([1])
    expect(nextRecentView("error", [], true, 1)).toBe("loading")
  })

  it("gives up and shows the error once empty answers while behind run out", () => {
    expect(nextRecentView("loading", [], true, EMPTY_BEHIND_POLLS)).toBe("loading")
    expect(nextRecentView("loading", [], true, EMPTY_BEHIND_POLLS + 1)).toBe("error")
    expect(nextRecentView([1], [], true, EMPTY_BEHIND_POLLS + 1)).toBe("error")
  })
})
