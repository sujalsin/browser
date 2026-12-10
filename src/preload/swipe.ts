/// <reference lib="dom" />
// Two-finger swipe for back and forward (see shared/swipe.ts).
//
// The listener is passive: scrolling never waits for it. For ordinary scrolling
// it does two additions and returns; the rest only runs during a sideways
// gesture that the page itself has no use for.
import { ipcRenderer } from 'electron'
import { SWIPE_CHANNEL, SWIPE_ENABLED_CHANNEL, SWIPE_GAP_MS, judgeSwipe } from '../shared/swipe'

type Phase = 'new' | 'swiping' | 'over'

let phase: Phase = 'new'
let last = 0
let dx = 0
let dy = 0
let scrollers: Element[] = []
let enabled = true
let hideTimer = 0
const isTopPage = window === window.top

// Is swiping switched on? Asked once as the page starts, without waiting, so the
// very first swipe already works. (Frames just report; the browser decides.)
if (isTopPage) void ipcRenderer.invoke(SWIPE_ENABLED_CHANNEL).then((on: boolean) => (enabled = on === true)).catch(() => {})

/** Everything from `target` outwards that can scroll sideways. Looked up once per gesture. */
function sidewaysScrollers(target: EventTarget | null): Element[] {
  const found: Element[] = []
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue
    const overflow = getComputedStyle(el).overflowX
    if (overflow === 'auto' || overflow === 'scroll' || el === document.scrollingElement) found.push(el)
  }
  const page = document.scrollingElement
  if (page && !found.includes(page) && page.scrollWidth > page.clientWidth + 1) found.push(page)
  return found
}

/** Would the page itself scroll in that direction? Then the gesture is the page's. */
function pageScrolls(back: boolean): boolean {
  return scrollers.some((el) => (back ? el.scrollLeft > 0 : el.scrollLeft < el.scrollWidth - el.clientWidth - 1))
}

function canGo(back: boolean): boolean {
  // Frames inside a page cannot tell; the browser checks before it acts.
  if (!isTopPage) return true
  const nav = (window as unknown as { navigation?: { canGoBack: boolean; canGoForward: boolean } }).navigation
  return nav ? (back ? nav.canGoBack : nav.canGoForward) : history.length > 1
}

// ── the arrow that slides in from the edge ──

let arrow: HTMLElement | null = null

/** Built with style properties only (no style sheet), so a page's content policy cannot interfere. */
function makeArrow(): HTMLElement {
  const el = document.createElement('div')
  const s = el.style
  for (const [k, v] of Object.entries({
    position: 'fixed', top: '50%', width: '44px', height: '44px', 'margin-top': '-22px', 'border-radius': '50%', 'z-index': '2147483647',
    background: 'rgba(28, 27, 34, 0.86)', 'box-shadow': '0 4px 18px rgba(0, 0, 0, 0.28)', 'pointer-events': 'none', display: 'grid', 'place-items': 'center',
    opacity: '0', transition: 'opacity 140ms ease-out', contain: 'layout style paint',
  })) s.setProperty(k, v, 'important')
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', '20')
  svg.setAttribute('height', '20')
  svg.setAttribute('viewBox', '0 0 24 24')
  const path = document.createElementNS(NS, 'path')
  for (const [k, v] of Object.entries({ fill: 'none', stroke: '#fff', 'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) path.setAttribute(k, v)
  svg.appendChild(path)
  el.appendChild(svg)
  return el
}

function showArrow(back: boolean, progress: number) {
  if (!isTopPage) return
  if (!arrow) arrow = makeArrow()
  if (!arrow.isConnected) document.documentElement.appendChild(arrow)
  const s = arrow.style
  s.setProperty(back ? 'left' : 'right', '0', 'important')
  s.setProperty(back ? 'right' : 'left', 'auto', 'important')
  // Slides in from the edge and fills as the swipe nears completion.
  const inset = Math.round(-44 + progress * 62)
  s.setProperty('transform', `translateX(${back ? inset : -inset}px) scale(${0.8 + progress * 0.2})`, 'important')
  s.setProperty('opacity', String(Math.min(1, 0.25 + progress)), 'important')
  s.setProperty('background', progress >= 1 ? 'rgba(86, 72, 220, 0.95)' : 'rgba(28, 27, 34, 0.86)', 'important')
  arrow.querySelector('path')!.setAttribute('d', back ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7')
}

function hideArrow() {
  window.clearTimeout(hideTimer)
  if (!arrow?.isConnected) return
  arrow.style.setProperty('opacity', '0', 'important')
  const el = arrow
  window.setTimeout(() => el.style.opacity === '0' && el.remove(), 200)
}

function end() {
  phase = 'over'
  hideArrow()
}

window.addEventListener(
  'wheel',
  (e) => {
    // A pause starts a new gesture.
    if (e.timeStamp - last > SWIPE_GAP_MS) {
      phase = 'new'
      dx = 0
      dy = 0
    }
    last = e.timeStamp
    if (phase === 'over') return
    // Pinch-zoom arrives as wheel events with ctrl; a page that handles the wheel itself keeps it.
    if (e.ctrlKey || e.defaultPrevented) return end()
    dx += e.deltaX
    dy += e.deltaY
    const verdict = judgeSwipe(dx, dy)
    if (verdict.kind === 'wait') return
    if (verdict.kind === 'ignore') return end()

    if (phase === 'new') {
      if (!enabled) return end()
      scrollers = sidewaysScrollers(e.target)
      phase = 'swiping'
    }
    if (pageScrolls(verdict.back) || !canGo(verdict.back)) return end()

    showArrow(verdict.back, verdict.progress)
    if (verdict.progress >= 1) {
      phase = 'over'
      ipcRenderer.send(SWIPE_CHANNEL, verdict.back ? 'back' : 'forward')
      hideTimer = window.setTimeout(hideArrow, 350)
      return
    }
    // Fingers lifted before the end: put the arrow away.
    window.clearTimeout(hideTimer)
    hideTimer = window.setTimeout(hideArrow, SWIPE_GAP_MS + 60)
  },
  { passive: true },
)
