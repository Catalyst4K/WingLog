import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SleepHold } from './sleep-hold'

describe('SleepHold', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
  })
  afterEach(() => vi.useRealTimers())

  /** Asks every 5 s for `seconds`, and says whether it ever answered yes. */
  function run(hold: SleepHold, seconds: number): boolean {
    let missed = false
    for (let i = 0; i < seconds / 5; i++) {
      vi.setSystemTime(Date.now() + 5_000)
      missed = hold.missedWake() || missed
    }
    return missed
  }

  it('answers only after two minutes awake without a gap', () => {
    const hold = new SleepHold(5_000)
    expect(run(hold, 110)).toBe(false)
    expect(run(hold, 15)).toBe(true)
  })

  it('starts counting again after a sleep', () => {
    const hold = new SleepHold(5_000)
    expect(run(hold, 90)).toBe(false)
    vi.setSystemTime(Date.now() + 15 * 60_000)
    expect(run(hold, 90)).toBe(false)
  })
})
