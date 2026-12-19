import { describe, expect, it } from 'vitest'
import { greatCircleM } from '@shared/geo'
import type { LogbookFlight } from '@shared/ipc'
import { buildHomeStats, type HomeStatsSources } from './home-stats'
import { flightMaker, TEST_AIRPORTS } from './test-flights'

const completed = flightMaker()

const NOW = new Date('2026-12-19T12:00:00.000Z')
const FLEET = new Map([
  [1, { registration: 'G-EUPT', icaoType: 'A319' }],
  [2, { registration: 'G-ZBAB', icaoType: 'B744' }],
  [3, { registration: 'G-EUUU', icaoType: 'A320' }]
])

/** Stats over the flights, with this fleet, no landings unless given, and "now" in December 2026. */
function statsOf(
  flights: LogbookFlight[],
  over: Partial<HomeStatsSources> = {}
): ReturnType<typeof buildHomeStats> {
  return buildHomeStats({
    flights,
    aircraft: FLEET,
    landings: [],
    airports: TEST_AIRPORTS,
    now: NOW,
    ...over
  })
}

describe('buildHomeStats: an empty logbook', () => {
  it('is all zero, with no record and twelve empty months', () => {
    const stats = statsOf([])
    expect(stats.totals).toEqual({
      flights: 0,
      blockMinutes: 0,
      distanceM: 0,
      airports: 0,
      aircraft: 0,
      countries: 0
    })
    expect(Object.values(stats.records).every((record) => record === null)).toBe(true)
    expect(stats.flightsWithLanding).toBe(0)
    expect(stats.months).toHaveLength(12)
    expect(stats.months.every((m) => m.flights === 0)).toBe(true)
    expect(stats.topRoutes).toEqual([])
    expect(stats.topTypes).toEqual([])
    expect(stats.typeCount).toBe(0)
  })
})

describe('buildHomeStats: the totals', () => {
  const flights = [
    completed({ depIcao: 'EGLL', arrIcao: 'KJFK', blockMinutes: 480, aircraftId: 2 }),
    completed({ depIcao: 'KJFK', arrIcao: 'EGLL', blockMinutes: 420, aircraftId: 2 }),
    completed({ depIcao: 'EGLL', arrIcao: 'EGCC', blockMinutes: null, aircraftId: 1 }),
    completed({
      depIcao: 'VHHH',
      arrIcao: 'VHHH',
      blockMinutes: 45,
      simRegistration: 'N123AB',
      simIcaoType: 'C172'
    })
  ]

  it('adds the flights and block time, treating a missing block time as none', () => {
    const { totals } = statsOf(flights)
    expect(totals.flights).toBe(4)
    expect(totals.blockMinutes).toBe(480 + 420 + 45)
  })

  it('adds the great-circle distances, a flight that lands where it left adding none, and an unlisted airport adding none', () => {
    const expected =
      greatCircleM(TEST_AIRPORTS.coords('EGLL')!, TEST_AIRPORTS.coords('KJFK')!) * 2 +
      greatCircleM(TEST_AIRPORTS.coords('EGLL')!, TEST_AIRPORTS.coords('EGCC')!)
    expect(statsOf(flights).totals.distanceM).toBeCloseTo(expected, 6)
    expect(statsOf(flights).totals.distanceM).toBeGreaterThan(6000 * 1852)
    expect(statsOf([completed({ depIcao: 'EGLL', arrIcao: 'ZZZZ' })]).totals.distanceM).toBe(0)
  })

  it('counts each airport, aircraft and country once, a free flight’s sim aircraft included', () => {
    const { totals } = statsOf(flights)
    expect(totals.airports).toBe(4) // EGLL, KJFK, EGCC, VHHH
    expect(totals.aircraft).toBe(3) // G-ZBAB, G-EUPT, N123AB
    expect(totals.countries).toBe(3) // GB, US, HK
  })

  it('does not count a flight with no aircraft at all as one', () => {
    expect(statsOf([completed({ depIcao: 'EGLL', arrIcao: 'EDDF' })]).totals.aircraft).toBe(0)
  })

  it('still counts an airport that is not in the list, though it has no country', () => {
    const { totals } = statsOf([completed({ depIcao: 'EGLL', arrIcao: 'ZZZZ' })])
    expect(totals.airports).toBe(2)
    expect(totals.countries).toBe(1)
  })
})

describe('buildHomeStats: the records', () => {
  it('names the most flown route with both directions together, ties going to the earlier code', () => {
    const { records } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'KJFK' }),
      completed({ depIcao: 'KJFK', arrIcao: 'EGLL' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF' }),
      completed({ depIcao: 'EDDF', arrIcao: 'EGLL' }),
      completed({ depIcao: 'VHHH', arrIcao: 'VHHH' })
    ])
    expect(records.mostFlownRoute).toEqual({ depIcao: 'EDDF', arrIcao: 'EGLL', flights: 2 })
  })

  it('gives the longest flight by block time, the later of two equal ones, and skips a flight with no block time', () => {
    const early = completed({
      depIcao: 'EGLL',
      arrIcao: 'KJFK',
      blockMinutes: 480,
      flightNumber: 'BAW1',
      actualInUtc: '2026-01-01T10:00:00.000Z'
    })
    const late = completed({
      depIcao: 'KJFK',
      arrIcao: 'EGLL',
      blockMinutes: 480,
      flightNumber: 'BAW2',
      actualInUtc: '2026-02-01T10:00:00.000Z'
    })
    const none = completed({ depIcao: 'EGLL', arrIcao: 'OMDB', blockMinutes: null })
    expect(statsOf([early, none, late]).records.longestFlight).toEqual({
      flightId: late.id,
      flightNumber: 'BAW2',
      depIcao: 'KJFK',
      arrIcao: 'EGLL',
      dateUtc: '2026-02-01T10:00:00.000Z',
      blockMinutes: 480
    })
    expect(statsOf([none]).records.longestFlight).toBeNull()
  })

  it('gives the favourite type, the most flown aircraft by registration and their counts', () => {
    const { records, totals } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', aircraftId: 1 }),
      completed({ depIcao: 'EDDF', arrIcao: 'EGLL', aircraftId: 1 }),
      completed({ depIcao: 'EGLL', arrIcao: 'KJFK', aircraftId: 2 }),
      completed({ depIcao: 'EGLL', arrIcao: 'EGCC', aircraftId: 3 })
    ])
    expect(records.favouriteType).toEqual({ icaoType: 'A319', flights: 2 })
    expect(records.mostFlownAircraft).toEqual({ registration: 'G-EUPT', icaoType: 'A319', flights: 2 })
    expect(totals.aircraft).toBe(3)
  })

  it('breaks a tie in the favourite type by the one flown most recently', () => {
    const { records } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', aircraftId: 1, actualInUtc: '2026-01-01T10:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'KJFK', aircraftId: 2, actualInUtc: '2026-03-01T10:00:00.000Z' })
    ])
    expect(records.favouriteType).toEqual({ icaoType: 'B744', flights: 1 })
  })

  it('reads a free flight’s sim registration and type when it has no fleet aircraft', () => {
    const { records } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', simRegistration: 'N123AB', simIcaoType: 'C172' }),
      completed({ depIcao: 'EDDF', arrIcao: 'EGLL', simRegistration: 'N123AB', simIcaoType: 'C172' })
    ])
    expect(records.mostFlownAircraft).toEqual({ registration: 'N123AB', icaoType: 'C172', flights: 2 })
    expect(records.favouriteType).toEqual({ icaoType: 'C172', flights: 2 })
  })

  it('names the most visited airport counting arrivals and departures', () => {
    const { records } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF' }),
      completed({ depIcao: 'EDDF', arrIcao: 'EGLL' }),
      completed({ depIcao: 'EGLL', arrIcao: 'KJFK' })
    ])
    expect(records.mostVisitedAirport).toEqual({ icao: 'EGLL', visits: 3 })
  })

  it('lists the countries visited, sorted, and gives none for a logbook with no airport in the list', () => {
    const { records } = statsOf([
      completed({ depIcao: 'KJFK', arrIcao: 'EGLL' }),
      completed({ depIcao: 'EGLL', arrIcao: 'OMDB' })
    ])
    expect(records.countriesVisited).toEqual({ count: 3, codes: ['AE', 'GB', 'US'] })
    expect(statsOf([completed({ depIcao: 'ZZZZ', arrIcao: 'YYYY' })]).records.countriesVisited).toBeNull()
  })

  it('gives the first flight by date, passing over a flight that has no date', () => {
    const first = completed({
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      flightNumber: 'FIRST',
      actualInUtc: '2025-11-02T09:00:00.000Z'
    })
    const { records } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-04-01T09:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'KJFK', actualInUtc: null }),
      first
    ])
    expect(records.firstFlight).toEqual({
      flightId: first.id,
      flightNumber: 'FIRST',
      depIcao: 'EGLL',
      arrIcao: 'EGCC',
      dateUtc: '2025-11-02T09:00:00.000Z'
    })
    expect(
      statsOf([completed({ depIcao: 'EGLL', arrIcao: 'KJFK', actualInUtc: null })]).records.firstFlight
    ).toBeNull()
  })

  it('takes a flight’s date from its on or off block time when it has no in-block time (an import)', () => {
    const imported = completed({
      depIcao: 'EGLL',
      arrIcao: 'KJFK',
      actualInUtc: null,
      actualOnUtc: '2024-05-05T10:00:00.000Z'
    })
    expect(statsOf([imported]).records.firstFlight?.dateUtc).toBe('2024-05-05T10:00:00.000Z')
  })

  it('gives the busiest month, even one outside the last twelve', () => {
    const { records, months } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2024-08-01T09:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2024-08-20T09:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-11-20T09:00:00.000Z' })
    ])
    expect(records.busiestMonth).toEqual({ month: '2024-08', flights: 2 })
    expect(months.reduce((sum, m) => sum + m.flights, 0)).toBe(1)
  })
})

describe('buildHomeStats: the smoothest landing', () => {
  const a = completed({ depIcao: 'EGLL', arrIcao: 'EDDF', flightNumber: 'BAW1' })
  const b = completed({ depIcao: 'EDDF', arrIcao: 'EGLL', flightNumber: 'BAW2' })
  const c = completed({ depIcao: 'EGLL', arrIcao: 'KJFK' })

  it('is the landing nearest 0 going down, in metres a second (SI, as it crosses IPC), with how many flights have a landing', () => {
    const stats = statsOf([a, b, c], {
      landings: [
        { flightId: a.id, verticalSpeedMs: -1.5 },
        { flightId: b.id, verticalSpeedMs: -0.066 },
        { flightId: b.id, verticalSpeedMs: -2.2 }
      ]
    })
    expect(stats.records.smoothestLanding).toEqual({
      flightId: b.id,
      flightNumber: 'BAW2',
      depIcao: 'EDDF',
      arrIcao: 'EGLL',
      dateUtc: b.actualInUtc,
      verticalSpeedMs: -0.066
    })
    expect(stats.flightsWithLanding).toBe(2)
  })

  it('ignores a touchdown that was going up, one with no real number, and one of a flight that is not in the logbook', () => {
    const stats = statsOf([a], {
      landings: [
        { flightId: a.id, verticalSpeedMs: 0.4 },
        { flightId: a.id, verticalSpeedMs: Number.NaN },
        { flightId: 9999, verticalSpeedMs: -0.01 }
      ]
    })
    expect(stats.records.smoothestLanding).toBeNull()
    expect(stats.flightsWithLanding).toBe(1)
  })

  it('is none for a logbook with no landings recorded', () => {
    const stats = statsOf([a, b])
    expect(stats.records.smoothestLanding).toBeNull()
    expect(stats.flightsWithLanding).toBe(0)
  })

  it('takes the earlier flight when two landings are equally smooth', () => {
    const stats = statsOf([a, b], {
      landings: [
        { flightId: b.id, verticalSpeedMs: -0.5 },
        { flightId: a.id, verticalSpeedMs: -0.5 }
      ]
    })
    expect(stats.records.smoothestLanding?.flightId).toBe(a.id)
  })
})

describe('buildHomeStats: the last 12 months', () => {
  it('runs from the same month last year to this one, a month with no flights as 0', () => {
    const { months } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-12-02T09:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-12-18T09:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-07-18T09:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-01-31T23:59:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2025-12-31T23:59:00.000Z' })
    ])
    expect(months.map((m) => m.month)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12'
    ])
    expect(months.filter((m) => m.flights > 0)).toEqual([
      { month: '2026-01', flights: 1 },
      { month: '2026-07', flights: 1 },
      { month: '2026-12', flights: 2 }
    ])
  })

  it('crosses the year boundary', () => {
    const { months } = statsOf(
      [completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2025-12-20T09:00:00.000Z' })],
      {
        now: new Date('2026-02-10T12:00:00.000Z')
      }
    )
    expect(months[0].month).toBe('2025-03')
    expect(months[11].month).toBe('2026-02')
    expect(months.find((m) => m.month === '2025-12')?.flights).toBe(1)
  })

  it('places a flight in the month it landed in UTC', () => {
    const { months } = statsOf([
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-11-30T23:30:00.000Z' })
    ])
    expect(months.find((m) => m.month === '2026-11')?.flights).toBe(1)
    expect(months.find((m) => m.month === '2026-12')?.flights).toBe(0)
  })
})

describe('buildHomeStats: the top lists', () => {
  const airports = ['EGCC', 'EDDF', 'KJFK', 'OMDB', 'VHHH']

  it('gives the top five routes, both directions together, and says how many types there are', () => {
    const flights = [
      ...airports.flatMap((icao, i) =>
        Array.from({ length: i + 1 }, () => completed({ depIcao: 'EGLL', arrIcao: icao }))
      ),
      completed({ depIcao: 'KJFK', arrIcao: 'EGLL' }),
      completed({ depIcao: 'ZZZZ', arrIcao: 'EGLL' })
    ]
    const { topRoutes } = statsOf(flights)
    expect(topRoutes).toHaveLength(5)
    expect(topRoutes[0]).toEqual({ depIcao: 'EGLL', arrIcao: 'VHHH', flights: 5 })
    expect(topRoutes.find((r) => r.arrIcao === 'KJFK' || r.depIcao === 'KJFK')?.flights).toBe(4)
  })

  it('gives the top five types, most flown first, with the number of types flown', () => {
    const types = ['A319', 'B744', 'A320', 'C172', 'B738', 'E190', 'DH8D']
    const fleet = new Map(types.map((icaoType, i) => [i + 1, { registration: `G-AAA${i}`, icaoType }]))
    const flights = types.flatMap((_, i) =>
      Array.from({ length: types.length - i }, () =>
        completed({ depIcao: 'EGLL', arrIcao: 'EDDF', aircraftId: i + 1 })
      )
    )
    const stats = statsOf(flights, { aircraft: fleet })
    expect(stats.topTypes).toEqual([
      { icaoType: 'A319', flights: 7 },
      { icaoType: 'B744', flights: 6 },
      { icaoType: 'A320', flights: 5 },
      { icaoType: 'C172', flights: 4 },
      { icaoType: 'B738', flights: 3 }
    ])
    expect(stats.typeCount).toBe(7)
  })
})
