import { describe, expect, it } from 'vitest'
import { parsePressure, tabsToSleep, type MemoryPicture, type SleepCandidate } from './memory-guard'

const NOW = 10_000_000
const min = (n: number) => NOW - n * 60_000
const tab = (id: string, minutesAgo: number, memoryMB = 300): SleepCandidate => ({ id, lastActiveAt: min(minutesAgo), memoryMB })
const picture = (over: Partial<MemoryPicture>): MemoryPicture => ({ pressure: 'normal', browserMB: 2000, totalMB: 8192, candidates: [], now: NOW, ...over })

describe('tabsToSleep', () => {
  const tabs = [tab('c', 20), tab('a', 90), tab('e', 1), tab('b', 45), tab('d', 5), tab('f', 0.2)]

  it('does nothing while memory is fine', () => {
    expect(tabsToSleep(picture({ candidates: tabs }))).toEqual([])
  })
  it('under a warning, sleeps the older half of the tabs not used in the last two minutes', () => {
    expect(tabsToSleep(picture({ pressure: 'warning', candidates: tabs }))).toEqual(['a', 'b'])
    expect(tabsToSleep(picture({ pressure: 'warning', candidates: [tab('x', 10)] }))).toEqual(['x'])
    expect(tabsToSleep(picture({ pressure: 'warning', candidates: [tab('e', 1)] }))).toEqual([])
  })
  it('when critical, sleeps every background tab except one left seconds ago', () => {
    expect(tabsToSleep(picture({ pressure: 'critical', candidates: tabs }))).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
  it('trims itself when the browser alone uses too much, oldest first, only as far as needed', () => {
    // 8 GB Mac, browser at 4.2 GB: over 45% (3686 MB); needs to get under 38% (3113 MB).
    const heavy = [tab('a', 90, 400), tab('b', 45, 500), tab('c', 20, 600), tab('d', 5, 700)]
    expect(tabsToSleep(picture({ browserMB: 4200, candidates: heavy }))).toEqual(['a', 'b', 'c'])
    expect(tabsToSleep(picture({ browserMB: 3700, candidates: heavy }))).toEqual(['a', 'b'])
    expect(tabsToSleep(picture({ browserMB: 3600, candidates: heavy }))).toEqual([])
  })
  it('never picks a tab used in the last two minutes for that', () => {
    expect(tabsToSleep(picture({ browserMB: 6000, candidates: [tab('e', 1, 900), tab('f', 0.2, 900)] }))).toEqual([])
  })
  it('copes with unknown sizes and an unknown total', () => {
    expect(tabsToSleep(picture({ browserMB: 4200, candidates: [tab('a', 90, 0), tab('b', 45, 0)] }))).toEqual(['a', 'b'])
    expect(tabsToSleep(picture({ browserMB: 4200, totalMB: 0, candidates: [tab('a', 90)] }))).toEqual([])
  })
})

describe('parsePressure', () => {
  it('reads what macOS reports', () => {
    expect(parsePressure('1\n')).toBe('normal')
    expect(parsePressure('2\n')).toBe('warning')
    expect(parsePressure('4')).toBe('critical')
  })
  it('treats anything unreadable as normal', () => {
    for (const text of ['', 'error', null, undefined, '0']) expect(parsePressure(text)).toBe('normal')
  })
})
