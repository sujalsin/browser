/**
 * Two fingers sideways on the trackpad: back and forward, as in Safari and
 * Chrome. The engine has no such gesture of its own, so the page-start script
 * watches sideways scrolling that the page has no use for (see
 * preload/swipe.ts) and this decides what a run of it means.
 */

export const SWIPE_CHANNEL = 'swipe:navigate'
export const SWIPE_ENABLED_CHANNEL = 'swipe:enabled'

/** Sideways travel (in scroll pixels) that completes the gesture. */
export const SWIPE_DISTANCE = 240
/** A pause this long between scroll events starts a new gesture. */
export const SWIPE_GAP_MS = 160
/** Travel before the direction of a gesture is judged. */
const DECIDE_AFTER = 14

export type SwipeVerdict =
  /** Too little movement to tell yet. */
  | { kind: 'wait' }
  /** Not a sideways swipe (or the page wants the scrolling): leave this gesture alone. */
  | { kind: 'ignore' }
  /** A sideways swipe under way: `progress` 0…1 towards going `back` or forward. */
  | { kind: 'swipe'; back: boolean; progress: number }

/**
 * `dx`, `dy`: scrolling added up since the gesture began. With "natural"
 * scrolling, fingers moving right give negative `dx`: that is "back".
 */
export function judgeSwipe(dx: number, dy: number): SwipeVerdict {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax + ay < DECIDE_AFTER) return { kind: 'wait' }
  // Clearly sideways from the start, and staying so: ordinary scrolling drifts a little, a swipe does not.
  if (ax < ay * 2.5) return { kind: 'ignore' }
  return { kind: 'swipe', back: dx < 0, progress: Math.min(1, ax / SWIPE_DISTANCE) }
}

export function isSwipeDirection(value: unknown): value is 'back' | 'forward' {
  return value === 'back' || value === 'forward'
}
