import { expect, it } from 'vitest'
import { dateLanguage, dayHeading, flightCode, formatWait, parseTime } from './schedule-format'

const NOW = Date.parse('2026-12-18T22:45:00Z')
const MINUTE = 60_000

it('names today and tomorrow in UTC, and other days by weekday', () => {
  expect(dayHeading('2026-12-18', NOW, 'en-GB')).toEqual({ name: 'Today', date: 'Fri 18 Dec' })
  expect(dayHeading('2026-12-19', NOW, 'en-GB')).toEqual({ name: 'Tomorrow', date: 'Sat 19 Dec' })
  expect(dayHeading('2026-12-20', NOW, 'en-GB')).toEqual({ name: 'Sunday', date: '20 Dec' })
  expect(dayHeading('2026-12-17', NOW, 'en-GB')).toEqual({ name: 'Thursday', date: '17 Dec' })
  expect(dayHeading('2028-01-03', NOW, 'en-GB')).toEqual({ name: 'Monday', date: '3 Jan 2028' })
  expect(dayHeading('2026-12-19', NOW, 'fr').name).toBe('Demain')
})

it("uses the computer's form of the app's language for dates", () => {
  expect(dateLanguage('en', ['en-GB', 'en-US'])).toBe('en-GB')
  expect(dateLanguage('en', ['ko-GB', 'en-GB'])).toBe('en-GB')
  expect(dateLanguage('fr', ['en-GB'])).toBe('fr')
  expect(dateLanguage('zh-HK', ['zh-CN'])).toBe('zh-HK')
})

it('says a wait in minutes, then hours, then days', () => {
  expect(formatWait(0, 'en')).toBe('0 min')
  expect(formatWait(59.9 * MINUTE, 'en')).toBe('59 min')
  expect(formatWait(70 * MINUTE, 'en')).toBe('1 h 10')
  expect(formatWait(125 * MINUTE, 'en')).toBe('2 h 05')
  expect(formatWait(24 * 60 * MINUTE, 'en')).toBe('1 day')
  expect(formatWait(45 * MINUTE, 'ru')).toBe('45 мин')
  expect(formatWait(70 * MINUTE, 'ru')).toBe('1 ч 10 мин')
  expect(formatWait(80 * 60 * MINUTE, 'de')).toBe('3 Tage')
})

it('puts the code before the number once', () => {
  expect(flightCode('LTX', '201')).toBe('LTX201')
  expect(flightCode('LTX', 'LTX2')).toBe('LTX2')
  expect(flightCode(null, '02')).toBe('02')
  expect(flightCode('LTX', null)).toBeNull()
})

it('reads a time with or without its colon, and refuses what is not one', () => {
  expect(parseTime('14:20')).toBe('14:20')
  expect(parseTime('1420')).toBe('14:20')
  expect(parseTime(' 9:05 ')).toBe('09:05')
  for (const wrong of ['', '14', '24:00', '12:60', 'noon']) expect(parseTime(wrong)).toBeNull()
})
