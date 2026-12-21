import { describe, expect, it } from 'vitest'
import type { LogbookFlight } from './ipc'
import { flightDate, isLater, newestFlight } from './flight-date'

/** A completed flight with only the fields these helpers read set; the rest are never looked at. */
function flight(
  id: number,
  times: Partial<Pick<LogbookFlight, 'actualOutUtc' | 'actualOnUtc' | 'actualInUtc'>>
): LogbookFlight {
  return { id, actualOutUtc: null, actualOnUtc: null, actualInUtc: null, ...times } as LogbookFlight
}

describe('flightDate', () => {
  it('takes the in-block time, else touchdown, else off-block, and skips one that is not a date', () => {
    expect(
      flightDate(flight(1, { actualInUtc: '2026-12-17T10:40:00Z', actualOnUtc: '2026-12-17T10:31:00Z' }))
    ).toBe('2026-12-17T10:40:00Z')
    expect(flightDate(flight(1, { actualInUtc: 'not a date', actualOutUtc: '2026-12-17T09:00:00Z' }))).toBe(
      '2026-12-17T09:00:00Z'
    )
    expect(flightDate(flight(1, {}))).toBeNull()
  })
})

describe('isLater', () => {
  it('ranks a dated time above none, and a later time above an earlier one', () => {
    expect(isLater('2026-12-17T10:00:00Z', null)).toBe(true)
    expect(isLater(null, '2026-12-17T10:00:00Z')).toBe(false)
    expect(isLater('2026-12-17T10:00:00Z', '2026-12-16T10:00:00Z')).toBe(true)
    expect(isLater('2026-12-16T10:00:00Z', '2026-12-17T10:00:00Z')).toBe(false)
  })
})

describe('newestFlight', () => {
  it('is the one that landed last; an undated flight ranks below a dated one, and the higher id wins a tie', () => {
    const older = flight(1, { actualInUtc: '2026-12-16T10:00:00Z' })
    const newer = flight(2, { actualInUtc: '2026-12-17T10:00:00Z' })
    const undated = flight(3, {})
    const sameTime = flight(4, { actualInUtc: '2026-12-17T10:00:00Z' })
    expect(newestFlight([older, newer, undated])).toBe(newer)
    expect(newestFlight([newer, sameTime, older])).toBe(sameTime)
    expect(newestFlight([undated])).toBe(undated)
    expect(newestFlight([])).toBeNull()
  })
})
