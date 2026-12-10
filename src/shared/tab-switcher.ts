/**
 * ⌃Tab, the way Arc and macOS's ⌘Tab do it: tabs in the order you last used
 * them. One tap flips between your last two tabs; holding ⌃ and tapping Tab
 * again walks further back, with a small card showing where you are; letting
 * go of ⌃ goes there.
 */

/** Tabs shown in the card. More than a handful is slower than the sidebar. */
export const SWITCHER_TABS = 9

/**
 * The tabs to offer: the current one first, then the rest of the space most
 * recently used first. Tabs never opened in this session count as oldest, in
 * sidebar order.
 */
export function switcherOrder(tabs: { id: string; lastActiveAt: number }[], activeId: string | null, max = SWITCHER_TABS): string[] {
  const rest = tabs.filter((t) => t.id !== activeId)
  // A stable sort keeps sidebar order among tabs used at the same moment (or never).
  rest.sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0))
  const current = tabs.find((t) => t.id === activeId)
  return [...(current ? [current] : []), ...rest].slice(0, max).map((t) => t.id)
}

/** Where the highlight goes for one more ⌃Tab (`delta` 1) or ⌃⇧Tab (-1). */
export function stepSwitcher(index: number, delta: 1 | -1, count: number): number {
  return count ? (index + delta + count) % count : 0
}
