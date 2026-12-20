import { describe, expect, it } from 'vitest'
import { rotationFor, type LonLat } from './globe-geometry'
import {
  FADE_MS,
  REST_MS,
  TURN_MS,
  blendRotation,
  createRestTracker,
  easeOutCubic,
  startTurn,
  turnAt
} from './globe-turn'

const LONDON: LonLat = [-0.46, 51.47]
const HONG_KONG: LonLat = [113.9, 22.3]

describe('the decided timings', () => {
  it('rests 150 ms, turns over 450 ms, and fades over 120 ms for reduced motion', () => {
    expect([REST_MS, TURN_MS, FADE_MS]).toEqual([150, 450, 120])
  })
})

describe('easeOutCubic', () => {
  it('runs from 0 to 1, fast at first', () => {
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(1)).toBe(1)
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 6)
    expect(easeOutCubic(-1)).toBe(0)
    expect(easeOutCubic(2)).toBe(1)
  })
})

describe('blendRotation', () => {
  it('goes the short way round the antimeridian', () => {
    // From 170°E to 170°W is 20° east, not 340° west.
    const mid = blendRotation([-170, 0], [170, 0], 0.5)
    expect(Math.abs(mid[0])).toBeCloseTo(180, 6)
    expect(blendRotation([-170, 0], [170, 0], 1)[0]).toBeCloseTo(-190, 6)
  })

  it('moves the latitude straight', () => {
    expect(blendRotation([0, -10], [0, -30], 0.5)).toEqual([0, -20])
  })
})

describe('a turn', () => {
  it('has not moved at its start, and ends on the row at 450 ms', () => {
    const turn = startTurn(rotationFor(LONDON), HONG_KONG, 1_000)
    expect(turnAt(turn, 1_000)).toEqual({ rotation: turn.from, done: false })
    expect(turnAt(turn, 1_000 + TURN_MS - 1).done).toBe(false)
    expect(turnAt(turn, 1_000 + TURN_MS)).toEqual({ rotation: rotationFor(HONG_KONG), done: true })
    expect(turnAt(turn, 9_999).done).toBe(true)
  })

  it('eases out: more than half way at half the time', () => {
    const turn = startTurn([0, 0], [100, 0], 0)
    expect(Math.abs(turnAt(turn, TURN_MS / 2).rotation[0])).toBeGreaterThan(50)
  })

  it('bends from where the globe is when another row is rested on mid-turn', () => {
    const first = startTurn(rotationFor(LONDON), HONG_KONG, 0)
    const midway = turnAt(first, 200).rotation
    const second = startTurn(midway, [-74, 40.6], 200)
    expect(second.from).toEqual(midway)
    expect(turnAt(second, 200).rotation).toEqual(midway)
    expect(turnAt(second, 200 + TURN_MS).rotation).toEqual(rotationFor([-74, 40.6]))
  })
})

describe('the rest tracker', () => {
  it('turns nothing before the pointer has rested 150 ms', () => {
    const tracker = createRestTracker<string>()
    tracker.point('a', 0)
    expect(tracker.settle(149)).toBeNull()
    expect(tracker.settle(150)).toBe('a')
  })

  it('turns once per rested row, not on every check', () => {
    const tracker = createRestTracker<string>()
    tracker.point('a', 0)
    expect(tracker.settle(200)).toBe('a')
    expect(tracker.settle(400)).toBeNull()
  })

  it('turns nothing when five rows are swept in 100 ms and the pointer leaves', () => {
    const tracker = createRestTracker<string>()
    ;['a', 'b', 'c', 'd', 'e'].forEach((key, i) => tracker.point(key, i * 20))
    expect(tracker.settle(100)).toBeNull()
    tracker.leave()
    expect(tracker.settle(1_000)).toBeNull()
    expect(tracker.pinned()).toBeNull()
  })

  it('counts the rest from the last row the pointer moved to', () => {
    const tracker = createRestTracker<string>()
    ;['a', 'b', 'c', 'd', 'e'].forEach((key, i) => tracker.point(key, i * 20))
    expect(tracker.settle(229)).toBeNull()
    expect(tracker.settle(230)).toBe('e')
  })

  it('pointing again at the same row does not restart its rest', () => {
    const tracker = createRestTracker<string>()
    tracker.point('a', 0)
    tracker.point('a', 100)
    expect(tracker.settle(150)).toBe('a')
  })

  it('keeps the last row rested on, pinned, when the pointer leaves the list', () => {
    const tracker = createRestTracker<string>()
    tracker.point('a', 0)
    tracker.settle(200)
    tracker.point('b', 300)
    tracker.leave()
    expect(tracker.settle(600)).toBeNull()
    expect(tracker.pinned()).toBe('a')
  })

  it('turns back to the pinned row on a rest once the globe was moved away by hand, and not before (L1)', () => {
    const tracker = createRestTracker<string>()
    tracker.point('a', 0)
    expect(tracker.settle(200)).toBe('a')
    tracker.leave()
    tracker.point('a', 300)
    expect(tracker.settle(500)).toBeNull() // still looking at it
    tracker.leave()
    tracker.release() // a drag took the globe away
    expect(tracker.pinned()).toBe('a') // the row stays marked
    tracker.point('a', 600)
    expect(tracker.settle(800)).toBe('a')
    tracker.leave()
    tracker.point('a', 900)
    expect(tracker.settle(1100)).toBeNull() // back on it: nothing more to do
  })

  it('turns again when the pointer comes back to the pinned row after resting on another', () => {
    const tracker = createRestTracker<string>()
    tracker.point('a', 0)
    tracker.settle(200)
    tracker.point('b', 300)
    expect(tracker.settle(450)).toBe('b')
    tracker.point('a', 500)
    expect(tracker.settle(650)).toBe('a')
  })
})
