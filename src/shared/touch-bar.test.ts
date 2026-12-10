import { describe, expect, it } from 'vitest'
import { NO_PAGE, TOUCH_BAR_TABS, touchBarModel, type TouchBarInput } from './touch-bar'

const tab = (id: string, title: string, url = `https://www.${id}.com/page`, audible = false) => ({ id, title, url, audible })
const input = (over: Partial<TouchBarInput>): TouchBarInput => ({ tabs: [], activeId: null, canGoBack: false, canGoForward: false, loading: false, media: null, ...over })

describe('touchBarModel', () => {
  it('with no page open, invites a search', () => {
    const m = touchBarModel(input({}))
    expect(m.address).toBe(NO_PAGE)
    expect(m.tabs).toEqual([])
  })
  it('shows the site of the tab you are on, without "www."', () => {
    const m = touchBarModel(input({ tabs: [tab('github', 'Pull requests')], activeId: 'github', canGoBack: true }))
    expect(m.address).toBe('github.com')
    expect(m.canGoBack).toBe(true)
    expect(m.canGoForward).toBe(false)
  })
  it('lists the tabs, marking the current one and one making sound', () => {
    const m = touchBarModel(input({ tabs: [tab('a', 'Inbox'), tab('b', 'Lo-fi beats', undefined, true), tab('c', '')], activeId: 'a' }))
    expect(m.tabs).toEqual([
      { id: 'a', label: '● Inbox' },
      { id: 'b', label: '♪ Lo-fi beats' },
      { id: 'c', label: 'c.com' },
    ])
  })
  it('shortens long titles and tidies whitespace', () => {
    const m = touchBarModel(input({ tabs: [tab('a', '  A very   long title that goes on and on and on  ')], activeId: null }))
    expect(m.tabs[0].label).toBe('A very long title t…')
  })
  it('falls back to the site when a page has no title of its own', () => {
    const m = touchBarModel(input({ tabs: [{ id: 'x', title: 'https://example.org/a', url: 'https://example.org/a' }], activeId: null }))
    expect(m.tabs[0].label).toBe('example.org')
  })
  it('with very many tabs keeps a window around the current one', () => {
    const tabs = Array.from({ length: 60 }, (_, i) => tab(`t${i}`, `Tab ${i}`))
    const first = touchBarModel(input({ tabs, activeId: 't0' }))
    expect(first.tabs).toHaveLength(TOUCH_BAR_TABS)
    expect(first.tabs[0].id).toBe('t0')
    const middle = touchBarModel(input({ tabs, activeId: 't30' }))
    expect(middle.tabs.some((t) => t.id === 't30')).toBe(true)
    expect(middle.tabs[0].id).toBe('t18')
    const last = touchBarModel(input({ tabs, activeId: 't59' }))
    expect(last.tabs[last.tabs.length - 1].id).toBe('t59')
  })
  it('the signature changes only when something on the bar changes', () => {
    const base = input({ tabs: [tab('a', 'Inbox')], activeId: 'a' })
    const sig = touchBarModel(base).signature
    expect(touchBarModel({ ...base, loading: true }).signature).toBe(sig) // not shown on the bar
    expect(touchBarModel({ ...base, canGoBack: true }).signature).not.toBe(sig)
    expect(touchBarModel({ ...base, tabs: [tab('a', 'Inbox (1)')] }).signature).not.toBe(sig)
    expect(touchBarModel({ ...base, media: { tabId: 'a', playing: true } }).signature).not.toBe(sig)
  })
})
