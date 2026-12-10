import { normalizeDomain } from './boosts'

/**
 * "Links to this site open in that space." For links that arrive from other
 * apps (Mail, Slack, a terminal), so work links land among the work tabs and
 * personal ones don't, without thinking about which space is in front.
 */
export interface LinkRule {
  /** A site, e.g. "github.com". Covers its subdomains too. */
  domain: string
  spaceId: string
}

export const MAX_LINK_RULES = 100

/** The space a link belongs in, or null if no rule covers it. The most specific rule wins. */
export function spaceForLink(url: string, rules: LinkRule[] | undefined): string | null {
  if (!rules?.length) return null
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
  } catch {
    return null
  }
  let best: LinkRule | null = null
  for (const rule of rules) {
    if (host !== rule.domain && !host.endsWith(`.${rule.domain}`)) continue
    if (!best || rule.domain.length > best.domain.length) best = rule
  }
  return best?.spaceId ?? null
}

/** Add or change a rule. Returns the new list, or null if the site is not a valid one. */
export function withLinkRule(rules: LinkRule[] | undefined, site: string, spaceId: string): LinkRule[] | null {
  const domain = normalizeDomain(site)
  if (!domain || !domain.includes('.') && domain !== 'localhost') return null
  const rest = (rules ?? []).filter((r) => r.domain !== domain)
  return [...rest, { domain, spaceId }].sort((a, b) => a.domain.localeCompare(b.domain)).slice(0, MAX_LINK_RULES)
}

/** Rules whose space still exists. */
export function validLinkRules(rules: unknown, spaceIds: Set<string>): LinkRule[] {
  if (!Array.isArray(rules)) return []
  return rules.filter((r): r is LinkRule => !!r && typeof r.domain === 'string' && typeof r.spaceId === 'string' && normalizeDomain(r.domain) === r.domain && spaceIds.has(r.spaceId)).slice(0, MAX_LINK_RULES)
}
