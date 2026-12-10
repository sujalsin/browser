import { describe, expect, it } from 'vitest'
import { SWIPE_DISTANCE, isSwipeDirection, judgeSwipe } from './swipe'

describe('judgeSwipe', () => {
  it('waits until there is enough movement to tell', () => {
    expect(judgeSwipe(-5, 1)).toEqual({ kind: 'wait' })
    expect(judgeSwipe(0, 0)).toEqual({ kind: 'wait' })
  })
  it('leaves ordinary (vertical or diagonal) scrolling alone', () => {
    expect(judgeSwipe(2, 40)).toEqual({ kind: 'ignore' })
    expect(judgeSwipe(-30, 30)).toEqual({ kind: 'ignore' })
    expect(judgeSwipe(-40, 20)).toEqual({ kind: 'ignore' })
  })
  it('fingers moving right (negative travel) mean back, left means forward', () => {
    expect(judgeSwipe(-60, 4)).toEqual({ kind: 'swipe', back: true, progress: 60 / SWIPE_DISTANCE })
    expect(judgeSwipe(120, -10)).toEqual({ kind: 'swipe', back: false, progress: 120 / SWIPE_DISTANCE })
  })
  it('is complete at the full distance and never more than complete', () => {
    expect(judgeSwipe(-SWIPE_DISTANCE, 0)).toEqual({ kind: 'swipe', back: true, progress: 1 })
    expect(judgeSwipe(SWIPE_DISTANCE * 3, 0)).toEqual({ kind: 'swipe', back: false, progress: 1 })
  })
  it('a swipe that drifts too far up or down stops counting', () => {
    expect(judgeSwipe(-200, 100)).toEqual({ kind: 'ignore' })
  })
})

describe('isSwipeDirection', () => {
  it('accepts only the two directions', () => {
    expect(isSwipeDirection('back')).toBe(true)
    expect(isSwipeDirection('forward')).toBe(true)
    for (const v of ['left', '', null, undefined, 1, {}]) expect(isSwipeDirection(v)).toBe(false)
  })
})
