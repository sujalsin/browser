import { describe, expect, it } from 'vitest'
import { spaceForLink, validLinkRules, withLinkRule } from './link-rules'

const rules = [
  { domain: 'github.com', spaceId: 'work' },
  { domain: 'gist.github.com', spaceId: 'personal' },
  { domain: 'atlassian.net', spaceId: 'work' },
]

describe('spaceForLink', () => {
  it('matches the site and its subdomains', () => {
    expect(spaceForLink('https://github.com/a/b/pull/3', rules)).toBe('work')
    expect(spaceForLink('https://www.github.com/', rules)).toBe('work')
    expect(spaceForLink('https://mycompany.atlassian.net/browse/X-1', rules)).toBe('work')
  })
  it('lets the more specific rule win', () => {
    expect(spaceForLink('https://gist.github.com/abc', rules)).toBe('personal')
  })
  it('does not match look-alikes', () => {
    expect(spaceForLink('https://notgithub.com/', rules)).toBeNull()
    expect(spaceForLink('https://github.com.evil.example/', rules)).toBeNull()
  })
  it('has no opinion on other sites or broken links', () => {
    expect(spaceForLink('https://example.com/', rules)).toBeNull()
    expect(spaceForLink('not a link', rules)).toBeNull()
    expect(spaceForLink('https://github.com/', [])).toBeNull()
    expect(spaceForLink('https://github.com/', undefined)).toBeNull()
  })
})

describe('withLinkRule', () => {
  it('accepts a site however it is typed', () => {
    expect(withLinkRule([], 'https://www.Linear.app/team/x', 'work')).toEqual([{ domain: 'linear.app', spaceId: 'work' }])
  })
  it('changes the space of a site that already has a rule', () => {
    expect(withLinkRule(rules, 'github.com', 'personal')!.find((r) => r.domain === 'github.com')).toEqual({ domain: 'github.com', spaceId: 'personal' })
    expect(withLinkRule(rules, 'github.com', 'personal')).toHaveLength(3)
  })
  it('refuses what is not a site', () => {
    for (const bad of ['', '   ', 'work stuff', 'com', 'http://']) expect(withLinkRule([], bad, 'work')).toBeNull()
  })
})

describe('validLinkRules', () => {
  it('drops rules for spaces that are gone and anything malformed', () => {
    const kept = validLinkRules([...rules, { domain: 'x.com', spaceId: 'deleted' }, { domain: 'BAD DOMAIN', spaceId: 'work' }, null, 'x', { domain: 'y.com' }], new Set(['work', 'personal']))
    expect(kept).toEqual(rules)
    expect(validLinkRules(undefined, new Set(['work']))).toEqual([])
  })
})
