/**
 * What happens when a page opens another window (a link with target=_blank,
 * or a script calling window.open): where it is shown, and whether it is
 * shown at all.
 *
 * Two rules matter more than the rest:
 *
 *  - The new page keeps its link to the page that opened it. Sign-in and
 *    payment windows report back to their opener and are closed by it; shown
 *    as a freshly loaded address instead, they sit there saying "you can close
 *    this window" and the first page never hears the result.
 *  - A page may open a window only when you did something (a click, a key).
 *    Pages that open windows by themselves are stopped, as in every other
 *    browser, with a way to allow the site.
 */

export const GESTURE_CHANNEL = 'page:gesture'
/** How long after a click or key press a page may still open a window (Chrome's figure). */
export const GESTURE_WINDOW_MS = 5000
/** Site permission under which "always allow pop-ups from this site" is remembered. */
export const POPUP_PERMISSION = 'popups'
/** Blocked pop-ups remembered per page, for the menu that offers to open them. */
export const MAX_BLOCKED_POPUPS = 5

export function hadRecentGesture(last: number | undefined, now: number): boolean {
  return last !== undefined && now - last >= 0 && now - last <= GESTURE_WINDOW_MS
}

export type OpenTarget =
  /** A window of its own (sign-in, payment): sized as the site asked. */
  | 'popup'
  /** The preview card over the page. */
  | 'peek'
  /** A new tab behind the current one (⌘-click). */
  | 'background-tab'
  /** A new tab, shown. */
  | 'tab'

export interface OpenRequest {
  /** How the engine classified it. */
  disposition: string
  /** The size and options a script asked for ("width=500,height=600"), if any. */
  features: string
  /** The name a script or form gave the window ("payWindow"), '' or '_blank' if none. */
  frameName: string
  /** A form is being posted into the new window. */
  hasPostBody: boolean
  /** Where the opening page lives. */
  from: 'tab' | 'pinned' | 'peek' | 'little'
  /** Setting: new-tab links from pinned tabs and favorites open in Peek. */
  peekFromPinned: boolean
}

export function openTarget(r: OpenRequest): OpenTarget {
  // Peek and Little Arc hold one page; whatever that page opens gets a window of its own.
  if (r.from === 'peek' || r.from === 'little') return 'popup'
  if (r.disposition === 'new-window' && r.features) return 'popup'
  // ⇧-click.
  if (r.disposition === 'new-window') return 'peek'
  if (r.disposition === 'background-tab') return r.from === 'pinned' && r.peekFromPinned ? 'peek' : 'background-tab'
  // A window with a name, or one a form posts into, is a step in something (paying, signing in), not a page to glance at.
  const named = r.frameName !== '' && r.frameName !== '_blank'
  if (r.from === 'pinned' && r.peekFromPinned && !named && !r.hasPostBody) return 'peek'
  return 'tab'
}

/**
 * May the page of a tab close that tab by itself? As in Chrome: only a window
 * that a page opened, or one that has shown a single page. A tab you opened
 * and browsed in is yours.
 */
export function pageMayClose(tab: { openedByPage: boolean; canGoBack: boolean; canGoForward: boolean }): boolean {
  return tab.openedByPage || !(tab.canGoBack || tab.canGoForward)
}

/**
 * Loads that fail for a passing reason (the network changed, the Mac just woke,
 * the connection was cut) and are worth one quiet retry before showing an error.
 */
const TRANSIENT = new Set([
  -21, // ERR_NETWORK_CHANGED
  -100, // ERR_CONNECTION_CLOSED
  -101, // ERR_CONNECTION_RESET
  -103, // ERR_CONNECTION_ABORTED
  -324, // ERR_EMPTY_RESPONSE
  -331, // ERR_NETWORK_IO_SUSPENDED
  -337, // ERR_HTTP2_PROTOCOL_ERROR
  -352, // ERR_HTTP2_PING_FAILED
  -356, // ERR_QUIC_PROTOCOL_ERROR
])
export const isTransientLoadError = (code: number): boolean => TRANSIENT.has(code)

/**
 * "Can't reach this site" errors: the name could not be looked up, there is
 * no connection, nothing answered. Often the address is simply wrong, and as
 * often the network was not ready for a moment (the Mac just woke, Wi-Fi or a
 * VPN was still connecting). The browser cannot tell which, so it shows the
 * error AND keeps trying for a while by itself, as Chrome's error page does.
 */
const UNREACHABLE = new Set([
  -7, // ERR_TIMED_OUT
  -15, // ERR_SOCKET_NOT_CONNECTED
  -102, // ERR_CONNECTION_REFUSED
  -105, // ERR_NAME_NOT_RESOLVED
  -106, // ERR_INTERNET_DISCONNECTED
  -109, // ERR_ADDRESS_UNREACHABLE
  -111, // ERR_TUNNEL_CONNECTION_FAILED
  -118, // ERR_CONNECTION_TIMED_OUT
  -130, // ERR_PROXY_CONNECTION_FAILED
  -137, // ERR_NAME_RESOLUTION_FAILED
])

/** Is this a failure the browser should keep retrying by itself? */
export const isRetryableLoadError = (code: number): boolean => TRANSIENT.has(code) || UNREACHABLE.has(code)

/** Waits before each further try while the error stays on screen (then it stops; "Try Again" and the network coming back still work). */
export const RETRY_DELAYS_MS = [2000, 6000, 20_000, 60_000]
