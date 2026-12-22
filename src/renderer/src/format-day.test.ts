import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './i18n'
import { formatClock, formatDay } from './format-day'
import { formatFlightDate } from './logbook/logbook-format'
import { formatDate } from './fleet/fleet-format'

// 23:30 UTC on 17 December: already the 18th in Hong Kong.
const LATE = '2026-12-17T23:30:00.000Z'

beforeEach(() => {
  vi.stubGlobal('navigator', { languages: ['en-GB'] })
  vi.stubEnv('TZ', 'Asia/Hong_Kong')
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await i18n.changeLanguage('en')
})

describe('a finished flight’s day and time', () => {
  it('is the UTC day and 24-hour time, with the zone, when UTC is chosen', () => {
    expect(formatDay(LATE, 'utc')).toBe('17 Dec 2026')
    expect(formatClock(LATE, 'utc')).toBe('23:30 UTC')
    expect(formatFlightDate(LATE, 'utc')).toBe('17 Dec 2026 · 23:30 UTC')
  })

  it('is this computer’s own day and time, with its zone, when local is chosen', () => {
    expect(formatDay(LATE, 'local')).toBe('18 Dec 2026')
    expect(formatClock(LATE, 'local')).toBe('07:30 GMT+8')
  })

  it('follows the app’s language, not the computer’s', async () => {
    await i18n.changeLanguage('de')
    expect(formatDay(LATE, 'utc')).toBe('17. Dez. 2026')
    expect(formatClock(LATE, 'utc')).toBe('23:30 UTC')
    expect(formatDate(LATE)).toContain('18.12.2026')
  })

  it('gives a dash with no date', () => {
    expect(formatDay(null, 'utc')).toBe('—')
    expect(formatFlightDate(null, 'utc')).toBe('—')
    expect(formatDate(null)).toBe('—')
  })
})
