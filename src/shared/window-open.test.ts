import { describe, expect, it } from 'vitest'
import { GESTURE_WINDOW_MS, hadRecentGesture, isRetryableLoadError, isTransientLoadError, openTarget, pageMayClose, type OpenRequest } from './window-open'

const req = (over: Partial<OpenRequest>): OpenRequest => ({ disposition: 'foreground-tab', features: '', frameName: '', hasPostBody: false, from: 'tab', peekFromPinned: true, ...over })

describe('where a newly opened page is shown', () => {
  it('a window with a size (sign-in, payment) is a window of its own, from anywhere', () => {
    for (const from of ['tab', 'pinned', 'peek', 'little'] as const) expect(openTarget(req({ disposition: 'new-window', features: 'width=500,height=600', from }))).toBe('popup')
  })
  it('an ordinary new-tab link opens a tab; ⌘-click opens it behind', () => {
    expect(openTarget(req({}))).toBe('tab')
    expect(openTarget(req({ disposition: 'background-tab' }))).toBe('background-tab')
  })
  it('⇧-click opens Peek', () => {
    expect(openTarget(req({ disposition: 'new-window' }))).toBe('peek')
  })
  it('from a pinned tab, links to glance at open in Peek', () => {
    expect(openTarget(req({ from: 'pinned' }))).toBe('peek')
    expect(openTarget(req({ from: 'pinned', frameName: '_blank' }))).toBe('peek')
    expect(openTarget(req({ from: 'pinned', disposition: 'background-tab' }))).toBe('peek')
    expect(openTarget(req({ from: 'pinned', peekFromPinned: false }))).toBe('tab')
  })
  it('…but a named window or a posted form (a payment, a sign-in step) gets a real tab', () => {
    expect(openTarget(req({ from: 'pinned', frameName: 'payWindow' }))).toBe('tab')
    expect(openTarget(req({ from: 'pinned', hasPostBody: true }))).toBe('tab')
  })
  it('Peek and Little Arc never swap their own page for the new one', () => {
    for (const from of ['peek', 'little'] as const) {
      expect(openTarget(req({ from }))).toBe('popup')
      expect(openTarget(req({ from, disposition: 'background-tab' }))).toBe('popup')
    }
  })
})

describe('a click or key press allows a window for a few seconds', () => {
  it('counts only a recent one', () => {
    expect(hadRecentGesture(1000, 1000)).toBe(true)
    expect(hadRecentGesture(1000, 1000 + GESTURE_WINDOW_MS)).toBe(true)
    expect(hadRecentGesture(1000, 1001 + GESTURE_WINDOW_MS)).toBe(false)
    expect(hadRecentGesture(undefined, 1000)).toBe(false)
    expect(hadRecentGesture(5000, 1000)).toBe(false)
  })
})

describe('may a page close its own tab', () => {
  it('yes if a page opened it, or it has only ever shown one page', () => {
    expect(pageMayClose({ openedByPage: true, canGoBack: true, canGoForward: false })).toBe(true)
    expect(pageMayClose({ openedByPage: false, canGoBack: false, canGoForward: false })).toBe(true)
  })
  it('no if you opened it and browsed in it', () => {
    expect(pageMayClose({ openedByPage: false, canGoBack: true, canGoForward: false })).toBe(false)
    expect(pageMayClose({ openedByPage: false, canGoBack: false, canGoForward: true })).toBe(false)
  })
})

describe('errors the browser keeps retrying by itself', () => {
  it('a name that could not be looked up, no connection, nothing answering', () => {
    // -105 is ERR_NAME_NOT_RESOLVED: as often a network that was not ready as a wrong address.
    for (const code of [-105, -106, -102, -118, -137, -21, -101]) expect(isRetryableLoadError(code)).toBe(true)
  })
  it('not a bad certificate, a blocked page or a page that is simply broken', () => {
    for (const code of [-3, -20, -200, -202, -310, -501]) expect(isRetryableLoadError(code)).toBe(false)
  })
})

describe('load errors worth one quiet retry', () => {
  it('passing network trouble is; a missing site or a bad certificate is not', () => {
    for (const code of [-21, -101, -331, -337]) expect(isTransientLoadError(code)).toBe(true)
    for (const code of [-3, -105, -106, -200, -202, -501]) expect(isTransientLoadError(code)).toBe(false)
  })
})
