import { describe, expect, it } from 'vitest'
import { stepSwitcher, switcherOrder } from './tab-switcher'

const t = (id: string, lastActiveAt: number) => ({ id, lastActiveAt })

describe('switcherOrder', () => {
  it('puts the current tab first, then the others most recently used first', () => {
    expect(switcherOrder([t('a', 10), t('b', 50), t('c', 30), t('d', 40)], 'c')).toEqual(['c', 'b', 'd', 'a'])
  })
  it('keeps sidebar order among tabs that were never used', () => {
    expect(switcherOrder([t('a', 0), t('b', 0), t('c', 5), t('d', 0)], 'c')).toEqual(['c', 'a', 'b', 'd'])
  })
  it('works with no current tab', () => {
    expect(switcherOrder([t('a', 1), t('b', 2)], null)).toEqual(['b', 'a'])
  })
  it('offers at most a handful', () => {
    const many = Array.from({ length: 30 }, (_, i) => t(`t${i}`, i))
    const order = switcherOrder(many, 't0')
    expect(order).toHaveLength(9)
    expect(order.slice(0, 3)).toEqual(['t0', 't29', 't28'])
  })
})

describe('stepSwitcher', () => {
  it('goes round in both directions', () => {
    expect(stepSwitcher(0, 1, 4)).toBe(1)
    expect(stepSwitcher(3, 1, 4)).toBe(0)
    expect(stepSwitcher(0, -1, 4)).toBe(3)
    expect(stepSwitcher(0, 1, 0)).toBe(0)
  })
})
