/**
 * Which tabs to put to sleep when memory is short.
 *
 * A slow Mac is mostly a Mac that has run out of memory and is swapping. The
 * idle timer and the fixed limit on loaded tabs know nothing about how much
 * memory is actually left; this does. Two signals:
 *
 *   - macOS's own verdict (normal / warning / critical), which counts every
 *     app, not just this one;
 *   - how much of the Mac's memory the browser itself is using.
 *
 * Tabs go to sleep least-recently-used first. Sleeping costs a reload when you
 * come back to the tab, so nothing is done while memory is fine.
 */

export type Pressure = 'normal' | 'warning' | 'critical'

export interface SleepCandidate {
  id: string
  /** When you last looked at the tab (ms). */
  lastActiveAt: number
  /** Memory its page uses now, in MB (0 if unknown). */
  memoryMB: number
}

export interface MemoryPicture {
  pressure: Pressure
  /** Memory used by the whole browser, MB. */
  browserMB: number
  /** Memory in this computer, MB. */
  totalMB: number
  /** Background tabs that may sleep (not playing sound, no typed text, not on screen). */
  candidates: SleepCandidate[]
  now: number
}

/** The browser starts trimming itself above this share of the computer's memory… */
export const BROWSER_SHARE_HIGH = 0.45
/** …and stops once it is back under this one. */
export const BROWSER_SHARE_OK = 0.38
/** Tabs used this recently are left alone unless memory is critical. */
export const RECENT_MS = 2 * 60_000
const JUST_NOW_MS = 30_000

export function tabsToSleep(m: MemoryPicture): string[] {
  const oldestFirst = [...m.candidates].sort((a, b) => a.lastActiveAt - b.lastActiveAt)
  if (m.pressure === 'critical') {
    // The system is out of memory: everything in the background goes, bar what you left seconds ago.
    return oldestFirst.filter((c) => m.now - c.lastActiveAt > JUST_NOW_MS).map((c) => c.id)
  }
  const settled = oldestFirst.filter((c) => m.now - c.lastActiveAt > RECENT_MS)
  if (m.pressure === 'warning') {
    // Getting tight: the older half now; the check a minute later takes more if it did not help.
    return settled.slice(0, Math.ceil(settled.length / 2)).map((c) => c.id)
  }
  if (m.totalMB > 0 && m.browserMB > m.totalMB * BROWSER_SHARE_HIGH) {
    const target = m.totalMB * BROWSER_SHARE_OK
    const ids: string[] = []
    let left = m.browserMB
    for (const c of settled) {
      if (left <= target) break
      ids.push(c.id)
      left -= c.memoryMB
    }
    return ids
  }
  return []
}

/** macOS reports memory pressure as 1 (normal), 2 (warning) or 4 (critical). */
export function parsePressure(text: string | null | undefined): Pressure {
  const level = Number(String(text ?? '').trim())
  return level >= 4 ? 'critical' : level >= 2 ? 'warning' : 'normal'
}
