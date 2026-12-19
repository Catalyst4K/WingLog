import { describe, expect, it } from 'vitest'
import { formatDay } from './format-day'

describe('formatDay', () => {
  it('gives the day with no time, in the locale’s own order', () => {
    const iso = '2026-12-17T10:00:00.000Z'
    expect(formatDay(iso)).toBe(
      new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    )
    expect(formatDay(iso)).toMatch(/2026/)
    expect(formatDay(iso)).not.toMatch(/:/)
  })

  it('gives a dash with no date', () => {
    expect(formatDay(null)).toBe('—')
  })
})
