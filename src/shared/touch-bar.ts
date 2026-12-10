/**
 * What the Touch Bar (MacBook Pro, 2016–2020) shows for the browser:
 *
 *   ‹  ›  ↻   [ site address ]   +   | the tabs of this space, to flick through |
 *
 * and, while a tab plays sound, a play/pause button. This file decides the
 * content; main/touch-bar.ts puts it on the bar. Kept separate so it can be
 * tested, and so the bar is only touched when something on it really changed.
 */

export interface TouchBarInput {
  /** Tabs of the current space, in sidebar order. */
  tabs: { id: string; title: string; url: string; audible?: boolean }[]
  activeId: string | null
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
  /** The tab that is playing (or was paused from the browser), if any. */
  media: { tabId: string; playing: boolean } | null
}

export interface TouchBarModel {
  canGoBack: boolean
  canGoForward: boolean
  /** Text on the address button. */
  address: string
  tabs: { id: string; label: string }[]
  media: { tabId: string; playing: boolean } | null
  /** Changes exactly when something shown on the bar changes. */
  signature: string
}

/** More than this many tabs do not fit a thumb-scroll comfortably; the nearest ones are kept. */
export const TOUCH_BAR_TABS = 24
const LABEL = 20

export const NO_PAGE = 'Search or enter address'

function hostOf(url: string): string {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.host.replace(/^www\./, '') : ''
  } catch {
    return ''
  }
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

export function touchBarModel(input: TouchBarInput): TouchBarModel {
  const active = input.tabs.find((t) => t.id === input.activeId)
  // A window of tabs around the one you are on, so it is always among them.
  let from = 0
  if (input.tabs.length > TOUCH_BAR_TABS) {
    const at = Math.max(0, input.tabs.findIndex((t) => t.id === input.activeId))
    from = Math.min(Math.max(0, at - Math.floor(TOUCH_BAR_TABS / 2)), input.tabs.length - TOUCH_BAR_TABS)
  }
  const tabs = input.tabs.slice(from, from + TOUCH_BAR_TABS).map((t) => {
    const name = clip(t.title && t.title !== t.url ? t.title : hostOf(t.url) || t.title || 'New Tab', LABEL)
    // The tab you are on is marked; one making sound says so.
    return { id: t.id, label: `${t.id === input.activeId ? '● ' : ''}${t.audible ? '♪ ' : ''}${name}` }
  })
  const address = active ? clip(hostOf(active.url) || active.title || NO_PAGE, 28) : NO_PAGE
  const model = { canGoBack: input.canGoBack, canGoForward: input.canGoForward, address, tabs, media: input.media }
  return { ...model, signature: JSON.stringify(model) }
}
