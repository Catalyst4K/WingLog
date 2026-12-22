import { beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import {
  ALL_RECORDS,
  ROTATING_FACTS,
  formatMonth,
  hasRecord,
  pickFact,
  recordWords,
  shortDate
} from './home-facts'
import { EMPTY_HOME_STATS, HOME_STATS } from './test-home-data'

const t = i18n.t.bind(i18n)

beforeAll(async () => {
  vi.stubGlobal('navigator', { languages: ['en-GB'] })
  await i18n.changeLanguage('en')
})

describe('which facts can take their turn', () => {
  it('has the seven of D4 taking turns, and all nine in the Stats view', () => {
    expect(ROTATING_FACTS).toEqual([
      'mostFlownRoute',
      'longestFlight',
      'favouriteType',
      'mostFlownAircraft',
      'mostVisitedAirport',
      'countriesVisited',
      'firstFlight'
    ])
    expect(ALL_RECORDS).toEqual([...ROTATING_FACTS, 'busiestMonth', 'smoothestLanding'])
  })

  it('counts the most flown route only once it has been flown twice', () => {
    const records = {
      ...HOME_STATS.records,
      mostFlownRoute: { depIcao: 'EGLL', arrIcao: 'VHHH', flights: 1 }
    }
    expect(hasRecord(records, 'mostFlownRoute')).toBe(false)
    // The Stats view lists it at any count.
    expect(hasRecord(records, 'mostFlownRoute', 'stats')).toBe(true)
    expect(hasRecord(HOME_STATS.records, 'mostFlownRoute')).toBe(true)
    expect(hasRecord(EMPTY_HOME_STATS.records, 'firstFlight')).toBe(false)
  })

  it('picks one of the facts the logbook can give, by the random number given', () => {
    expect(pickFact(HOME_STATS.records, 0)).toBe('mostFlownRoute')
    expect(pickFact(HOME_STATS.records, 0.99)).toBe('firstFlight')
    // With only the first flight known, that is the one, whatever the number.
    const onlyFirst = { ...EMPTY_HOME_STATS.records, firstFlight: HOME_STATS.records.firstFlight }
    expect(pickFact(onlyFirst, 0.5)).toBe('firstFlight')
    expect(pickFact(EMPTY_HOME_STATS.records, 0.5)).toBeNull()
  })
})

describe('recordWords', () => {
  const records = HOME_STATS.records
  const say = (key: Parameters<typeof recordWords>[1], place: 'home' | 'stats' = 'stats') =>
    recordWords(records, key, t, 'en-GB', place, 'utc')

  it('says each record with its value and detail, and names the flight to open where there is one', () => {
    expect(say('mostFlownRoute', 'home')).toEqual({
      label: 'Most flown',
      value: 'EGLL ⇄ VHHH',
      detail: '2 times',
      flightId: null
    })
    // The Stats view says a route flown once; Home does not.
    const once = { ...records, mostFlownRoute: { depIcao: 'EGLL', arrIcao: 'VHHH', flights: 1 } }
    expect(recordWords(once, 'mostFlownRoute', t, 'en-GB', 'stats', 'utc')).toMatchObject({
      detail: '1 time'
    })
    expect(recordWords(once, 'mostFlownRoute', t, 'en-GB', 'home', 'utc')).toBeNull()
    expect(say('longestFlight')).toEqual({
      label: 'Longest flight',
      value: 'BAW31 EGLL → VHHH',
      detail: '12:22',
      flightId: 3
    })
    expect(say('favouriteType')).toMatchObject({ value: 'A35K', detail: '3 flights' })
    expect(say('mostFlownAircraft')).toMatchObject({ value: 'G-XWBS', detail: '3 flights' })
    expect(say('mostVisitedAirport')).toMatchObject({ value: 'VHHH', detail: '4 arrivals and departures' })
    expect(say('countriesVisited')).toMatchObject({ value: '3', detail: null })
    expect(say('busiestMonth')).toMatchObject({ value: 'November 2026', detail: '2 flights' })
    expect(say('smoothestLanding')).toMatchObject({ value: '-88 fpm', detail: 'CPX5 at WSSS', flightId: 4 })
  })

  it('gives the first flight by its number alone on Home, with its route in the Stats view', () => {
    expect(say('firstFlight', 'home')).toMatchObject({
      label: 'First flight',
      value: 'BAW224',
      detail: '19 Oct 2026'
    })
    expect(say('firstFlight')).toMatchObject({ value: 'BAW224 EGLL → VHHH', flightId: 1 })
  })

  it('names a flight with no number by its route, and leaves the date out when there is none', () => {
    const plain = { ...records.firstFlight!, flightNumber: null, dateUtc: null }
    expect(
      recordWords({ ...records, firstFlight: plain }, 'firstFlight', t, 'en-GB', 'home', 'utc')
    ).toMatchObject({
      value: 'EGLL → VHHH',
      detail: null
    })
    const landing = { ...records.smoothestLanding!, flightNumber: null }
    expect(
      recordWords({ ...records, smoothestLanding: landing }, 'smoothestLanding', t, 'en-GB', 'stats', 'utc')
        ?.detail
    ).toBe('VHHH → WSSS at WSSS')
  })

  it('says one time and one flight in the singular', () => {
    const single = {
      ...records,
      favouriteType: { icaoType: 'A320', flights: 1 },
      mostVisitedAirport: { icao: 'EGLL', visits: 1 }
    }
    expect(recordWords(single, 'favouriteType', t, 'en-GB', 'stats', 'utc')?.detail).toBe('1 flight')
    expect(recordWords(single, 'mostVisitedAirport', t, 'en-GB', 'stats', 'utc')?.detail).toBe(
      '1 arrival or departure'
    )
  })

  it('has nothing to say for a record the logbook cannot give', () => {
    expect(recordWords(EMPTY_HOME_STATS.records, 'longestFlight', t, 'en-GB', 'stats', 'utc')).toBeNull()
  })
})

describe('dates', () => {
  it('says a day and a month in the app’s language, in UTC', () => {
    expect(formatMonth('2026-04', 'en-GB')).toBe('April 2026')
    expect(formatMonth('2026-04', 'de')).toBe('April 2026')
    expect(formatMonth('2026-03', 'fr')).toBe('mars 2026')
  })

  it('says the pane’s date in UTC, with the year only when it isn’t this year', () => {
    const now = new Date('2026-12-19T12:00:00.000Z')
    // Late in the UTC day: the same day as the Stats view gives it, wherever the computer is.
    expect(shortDate('2026-12-19T23:30:00.000Z', 'utc', now)).toBe('19 Dec')
    expect(shortDate('2025-12-31T23:30:00.000Z', 'utc', now)).toBe('31 Dec 2025')
    // New Year in UTC is this year, even where it is still the old year locally.
    expect(shortDate('2026-01-01T00:30:00.000Z', 'utc', new Date('2026-06-01T00:00:00.000Z'))).toBe('1 Jan')
  })
})
