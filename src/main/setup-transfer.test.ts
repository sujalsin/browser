import { describe, expect, it } from 'vitest'
import type { PersistedState } from '../shared/types'
import { applyArcPlan, type ArcPlan } from './arc-import'
import { exportSetup, parseSetup } from './setup-transfer'

function empty(): PersistedState {
  return {
    version: 2,
    spaces: [{ id: 'personal', name: 'Personal', color: '#7c6cf2', partition: 'persist:space-personal', pinned: [], today: [], lastTabId: null }],
    activeSpaceId: 'personal',
    tabs: [],
    folders: [],
    favorites: {},
    splits: [],
    boosts: [],
    activeTabId: null,
    archive: [],
    sidebarVisible: true,
    searchEngine: 'google',
    settings: { sleepAfterMinutes: 15, preferH264: false, archiveAfterHours: 12, appearance: 'system', peekFromPinned: true, littleArcForLinks: true, translateTo: 'en', autoPip: true, savePasswords: true, checkEngineUpdates: true, memorySaver: true, swipeNavigation: true },
    shields: { enabled: true, disabledSites: [], blockCookieBanners: true, upgradeHttps: true, stripTrackingParams: true },
  }
}

const plan: ArcPlan = {
  spaces: [
    {
      title: 'Work',
      profile: 'Default',
      color: '#3b82f6',
      pinned: [
        { type: 'tab', url: 'https://linear.app/team', title: 'Linear' },
        { type: 'folder', title: 'Docs', items: [{ type: 'tab', url: 'https://docs.example.com/a', title: 'Spec' }, { type: 'tab', url: 'https://docs.example.com/b', title: 'Notes' }] },
      ],
      today: [{ type: 'tab', url: 'https://github.com/pulls', title: 'Pull requests' }],
    },
    { title: 'Side project', profile: 'profile-2', color: '#10b981', pinned: [{ type: 'tab', url: 'https://vercel.com/', title: 'Vercel' }], today: [] },
  ],
  favorites: [{ type: 'tab', url: 'https://mail.example.com/', title: 'Mail', profile: 'Default' }],
}

let n = 0
const apply = (s: PersistedState, p: ArcPlan) =>
  applyArcPlan(s, p, { partitionFor: (profile) => (profile === 'Default' ? 'persist:space-personal' : `persist:setup-${profile}`), newId: () => `id${n++}`, palette: ['#111111'], now: 1000 })

/** A Mac set up with the plan above, plus a few things of its own. */
function arranged(): PersistedState {
  const s = empty()
  const created = apply(s, plan)
  s.spaces = s.spaces.filter((sp) => sp.id !== 'personal')
  s.spaces[1].gradient = '#f59e0b'
  s.boosts.push({ id: 'b1', domain: 'youtube.com', enabled: true, css: '.ad{display:none}', js: '', updated: 5 })
  s.linkRules = [{ domain: 'github.com', spaceId: created[0] }]
  s.settings.appearance = 'dark'
  s.shields.disabledSites = ['example.org']
  s.searchEngine = 'kagi'
  s.spaces.push({ id: 'priv', name: 'Private', color: '#6b7280', partition: 'private-1', pinned: [], today: [], lastTabId: null, private: true })
  return s
}

describe('moving a setup to another Mac', () => {
  it('what comes out of the file is what went in', () => {
    const file = parseSetup(JSON.parse(JSON.stringify(exportSetup(arranged(), 42))))!
    expect(file.plan).toEqual(plan)
    expect(file.looks).toEqual([{}, { gradient: '#f59e0b' }])
    expect(file.boosts).toEqual([{ domain: 'youtube.com', enabled: true, css: '.ad{display:none}', js: '' }])
    expect(file.linkRules).toEqual([{ domain: 'github.com', space: 0 }])
    expect(file.settings.appearance).toBe('dark')
    expect(file.shields.disabledSites).toEqual(['example.org'])
    expect(file.searchEngine).toBe('kagi')
  })
  it('private spaces never leave the Mac', () => {
    expect(exportSetup(arranged(), 42).plan.spaces.map((sp) => sp.title)).toEqual(['Work', 'Side project'])
  })
  it('arrives on the other Mac as new spaces, next to what is there', () => {
    const other = empty()
    other.tabs.push({ id: 'mine', spaceId: 'personal', url: 'https://example.com/', title: 'Mine', kind: 'today', createdAt: 1, lastActiveAt: 1 })
    other.spaces[0].today.push('mine')
    const file = parseSetup(JSON.parse(JSON.stringify(exportSetup(arranged(), 42))))!
    const created = apply(other, file.plan)
    expect(other.spaces.map((sp) => sp.name)).toEqual(['Personal', 'Work', 'Side project'])
    expect(other.spaces[0].today).toEqual(['mine'])
    expect(created).toHaveLength(2)
    // The first profile maps onto this Mac's main one; the second gets its own.
    expect(other.spaces[1].partition).toBe('persist:space-personal')
    expect(other.spaces[2].partition).toBe('persist:setup-profile-2')
    expect(other.folders.map((f) => f.name)).toEqual(['Docs'])
    expect(other.tabs.filter((t) => t.kind === 'favorite').map((t) => t.url)).toEqual(['https://mail.example.com/'])
  })
})

describe('a setup file is a file from outside', () => {
  it('is refused unless it is one', () => {
    for (const bad of [null, 7, 'x', [], {}, { kind: 'browser-setup', v: 2, plan: { spaces: [] } }, { kind: 'other', v: 1, plan: { spaces: [] } }, { kind: 'browser-setup', v: 1 }]) expect(parseSetup(bad)).toBeNull()
  })
  it('keeps only web addresses and sane values', () => {
    const file = parseSetup({
      kind: 'browser-setup',
      v: 1,
      plan: {
        spaces: [
          {
            title: 'x'.repeat(500),
            profile: '../../etc',
            color: 'red; background:url(evil)',
            pinned: [{ type: 'tab', url: 'javascript:alert(1)' }, { type: 'tab', url: 'file:///etc/passwd' }, { type: 'tab', url: 'https://ok.example/' }, { type: 'folder', title: 7, items: [{ type: 'folder', items: [] }, { type: 'tab', url: 'https://in.example/' }] }, 'junk', null],
            today: [{ type: 'folder', title: 'no folders here', items: [] }],
          },
        ],
        favorites: [{ type: 'tab', url: 'chrome://settings', profile: 'Default' }],
      },
      looks: [{ gradient: 'url(x)' }],
      boosts: [{ domain: 'BAD DOMAIN', js: 'x' }, { domain: 'ok.example', js: 'console.log(1)', enabled: 'yes' }],
      linkRules: [{ domain: 'a.com', space: 5 }, { domain: 'a.com', space: 0 }],
      settings: { appearance: 'neon', sleepAfterMinutes: 7, autoPip: 'yes', preferH264: true, unknownSetting: true, memorySaver: false },
      shields: { enabled: false, disabledSites: ['ok.com', 5, 'has space.com'] },
      searchEngine: 'evil',
    })!
    const space = file.plan.spaces[0]
    expect(space.title).toHaveLength(40)
    expect(space.profile).toBe('Default')
    expect(space.color).toBeNull()
    expect(space.pinned).toEqual([
      { type: 'tab', url: 'https://ok.example/', title: '' },
      { type: 'folder', title: 'Folder', items: [{ type: 'tab', url: 'https://in.example/', title: '' }] },
    ])
    expect(space.today).toEqual([])
    expect(file.plan.favorites).toEqual([])
    expect(file.looks).toEqual([{}])
    expect(file.boosts).toEqual([{ domain: 'ok.example', enabled: true, css: '', js: 'console.log(1)' }])
    expect(file.linkRules).toEqual([{ domain: 'a.com', space: 0 }])
    // Only listed settings with valid values; this Mac's video setting is not a file's to change.
    expect(file.settings).toEqual({ memorySaver: false })
    expect(file.shields).toEqual({ enabled: false, disabledSites: ['ok.com'] })
    expect(file.searchEngine).toBeUndefined()
  })
})
