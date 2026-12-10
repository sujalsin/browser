import type { Boost, PersistedState, Settings, ShieldsSettings, SearchEngineId } from '../shared/types'
import { ARC_DEFAULT_PROFILE, type ArcItem, type ArcPlan, type ArcTab } from './arc-import'
import { favoritesOf, folderById, tabById } from './model'

/**
 * Your setup as one file, to carry to another Mac: spaces with their pinned
 * tabs, folders and open tabs, favorites, Boosts, link rules, Shields choices
 * and settings. What is deliberately NOT in it: sign-ins (cookies), saved
 * passwords, history. Those stay on the Mac they were made on.
 *
 * The spaces travel in the same shape the Arc import reads, so bringing a
 * setup in is the same well-tested step: everything is ADDED as new spaces,
 * nothing that is already there is touched.
 */
export interface SetupFile {
  kind: 'browser-setup'
  v: 1
  exportedAt: number
  plan: ArcPlan
  /** Per space of `plan.spaces`, in the same order. */
  looks: { gradient?: string }[]
  boosts: Pick<Boost, 'domain' | 'enabled' | 'css' | 'js'>[]
  /** Link rules, by position of their space in `plan.spaces`. */
  linkRules: { domain: string; space: number }[]
  settings: Partial<Settings>
  shields: Partial<ShieldsSettings>
  searchEngine?: SearchEngineId
}

const MAX = { spaces: 40, items: 2000, text: 300, url: 4000, code: 200_000 }

export function exportSetup(s: PersistedState, now: number): SetupFile {
  const spaces = s.spaces.filter((sp) => !sp.private)
  // Profiles are named by position; the first space's profile is "the main one" on any Mac.
  const partitions = [...new Set(spaces.map((sp) => sp.partition))]
  const profileOf = (partition: string) => (partition === partitions[0] ? ARC_DEFAULT_PROFILE : `profile-${partitions.indexOf(partition) + 1}`)
  const tabOf = (id: string): ArcTab | null => {
    const tab = tabById(s, id)
    const url = tab?.pinnedUrl || tab?.url
    return tab && url && /^https?:/i.test(url) ? { type: 'tab', url, title: tab.title && tab.title !== tab.url ? tab.title : '' } : null
  }
  const itemsOf = (ids: string[]): ArcItem[] => {
    const out: ArcItem[] = []
    for (const id of ids) {
      const folder = folderById(s, id)
      if (folder) out.push({ type: 'folder', title: folder.name, items: folder.children.map(tabOf).filter((t): t is ArcTab => !!t) })
      else {
        const tab = tabOf(id)
        if (tab) out.push(tab)
      }
    }
    return out
  }
  const flat = (items: ArcItem[]): ArcTab[] => items.flatMap((i) => (i.type === 'tab' ? [i] : i.items.filter((x): x is ArcTab => x.type === 'tab')))
  return {
    kind: 'browser-setup',
    v: 1,
    exportedAt: now,
    plan: {
      spaces: spaces.map((sp) => ({ title: sp.name, profile: profileOf(sp.partition), color: sp.color, pinned: itemsOf(sp.pinned), today: flat(itemsOf(sp.today)) })),
      favorites: partitions.flatMap((partition) =>
        favoritesOf(s, partition)
          .map(tabOf)
          .filter((t): t is ArcTab => !!t)
          .map((t) => ({ ...t, profile: profileOf(partition) })),
      ),
    },
    looks: spaces.map((sp) => (sp.gradient ? { gradient: sp.gradient } : {})),
    boosts: s.boosts.map(({ domain, enabled, css, js }) => ({ domain, enabled, css, js })),
    linkRules: (s.linkRules ?? []).map((r) => ({ domain: r.domain, space: spaces.findIndex((sp) => sp.id === r.spaceId) })).filter((r) => r.space >= 0),
    settings: { ...s.settings },
    shields: { ...s.shields },
    searchEngine: s.searchEngine,
  }
}

const text = (v: unknown, max = MAX.text) => (typeof v === 'string' ? v.slice(0, max) : '')
const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

function readTab(v: unknown): ArcTab | null {
  const t = v as Partial<ArcTab> | null
  const url = text(t?.url, MAX.url)
  return t && /^https?:\/\/[^\s/]/i.test(url) ? { type: 'tab', url, title: text(t.title) } : null
}

function readItems(v: unknown, budget: { left: number }): ArcItem[] {
  const out: ArcItem[] = []
  for (const raw of Array.isArray(v) ? v : []) {
    if (budget.left <= 0) break
    const item = raw as { type?: unknown; title?: unknown; items?: unknown } | null
    if (item?.type === 'folder') {
      budget.left--
      // Folders hold tabs only (they do not nest here).
      out.push({ type: 'folder', title: text(item.title) || 'Folder', items: readItems(item.items, budget).filter((i) => i.type === 'tab') })
    } else {
      const tab = readTab(item)
      if (tab) (budget.left--, out.push(tab))
    }
  }
  return out
}

/**
 * Read a setup file. It is a file from outside, so nothing in it is trusted:
 * only web addresses are kept, text is cut to sane lengths, anything of the
 * wrong shape is dropped. Returns null if it is not a setup file at all.
 */
export function parseSetup(json: unknown): SetupFile | null {
  const f = json as Partial<SetupFile> | null
  if (!f || typeof f !== 'object' || f.kind !== 'browser-setup' || f.v !== 1 || !f.plan || !Array.isArray(f.plan.spaces)) return null
  const budget = { left: MAX.items }
  const profile = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(v) ? v : ARC_DEFAULT_PROFILE)
  const spaces = f.plan.spaces.slice(0, MAX.spaces).map((raw) => {
    const sp = (raw ?? {}) as { title?: unknown; profile?: unknown; color?: unknown; pinned?: unknown; today?: unknown }
    return {
      title: text(sp.title, 40) || 'Space',
      profile: profile(sp.profile),
      color: isColor(sp.color) ? sp.color : null,
      pinned: readItems(sp.pinned, budget),
      today: readItems(sp.today, budget).filter((i): i is ArcTab => i.type === 'tab'),
    }
  })
  const favorites = (Array.isArray(f.plan.favorites) ? f.plan.favorites : []).slice(0, 60).flatMap((raw) => {
    const tab = readTab(raw)
    return tab ? [{ ...tab, profile: profile((raw as { profile?: unknown })?.profile) }] : []
  })
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined)
  const st = (f.settings ?? {}) as Record<string, unknown>
  const sh = (f.shields ?? {}) as Record<string, unknown>
  // Settings are named one by one: a file cannot set anything that is not listed here.
  const settings: Partial<Settings> = {}
  for (const key of ['peekFromPinned', 'littleArcForLinks', 'autoPip', 'savePasswords', 'checkEngineUpdates', 'memorySaver', 'swipeNavigation'] as const) {
    const v = bool(st[key])
    if (v !== undefined) settings[key] = v
  }
  if ([0, 5, 15, 30, 60].includes(Number(st.sleepAfterMinutes))) settings.sleepAfterMinutes = Number(st.sleepAfterMinutes)
  if ([0, 12, 24, 168, 720].includes(Number(st.archiveAfterHours))) settings.archiveAfterHours = Number(st.archiveAfterHours)
  if (st.appearance === 'system' || st.appearance === 'light' || st.appearance === 'dark') settings.appearance = st.appearance
  if (typeof st.translateTo === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(st.translateTo)) settings.translateTo = st.translateTo
  const shields: Partial<ShieldsSettings> = {}
  for (const key of ['enabled', 'blockCookieBanners', 'upgradeHttps', 'stripTrackingParams'] as const) {
    const v = bool(sh[key])
    if (v !== undefined) shields[key] = v
  }
  if (Array.isArray(sh.disabledSites)) shields.disabledSites = sh.disabledSites.filter((d): d is string => typeof d === 'string' && /^[a-z0-9.-]{1,253}$/.test(d)).slice(0, 500)
  return {
    kind: 'browser-setup',
    v: 1,
    exportedAt: Number(f.exportedAt) || 0,
    plan: { spaces, favorites },
    looks: spaces.map((_, i) => {
      const g = (Array.isArray(f.looks) ? f.looks[i] : null) as { gradient?: unknown } | null
      return isColor(g?.gradient) ? { gradient: g!.gradient as string } : {}
    }),
    boosts: (Array.isArray(f.boosts) ? f.boosts : [])
      .slice(0, 200)
      .map((b) => b as Partial<Boost> | null)
      .filter((b): b is Boost => !!b && typeof b.domain === 'string' && /^[a-z0-9.-]{1,253}$/.test(b.domain))
      .map((b) => ({ domain: b.domain, enabled: b.enabled !== false, css: text(b.css, MAX.code), js: text(b.js, MAX.code) })),
    linkRules: (Array.isArray(f.linkRules) ? f.linkRules : [])
      .slice(0, 100)
      .map((r) => r as { domain?: unknown; space?: unknown } | null)
      .filter((r): r is { domain: string; space: number } => !!r && typeof r.domain === 'string' && /^[a-z0-9.-]{1,253}$/.test(r.domain) && Number.isInteger(r.space) && (r.space as number) >= 0 && (r.space as number) < spaces.length),
    settings,
    shields,
    searchEngine: ['google', 'duckduckgo', 'kagi', 'brave'].includes(String(f.searchEngine)) ? (f.searchEngine as SearchEngineId) : undefined,
  }
}
