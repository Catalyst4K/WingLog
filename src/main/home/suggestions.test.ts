import { describe, expect, it } from 'vitest'
import { buildSuggestions, fleetCurrentAirport, type SuggestionPlace } from './suggestions'
import { flightMaker } from './test-flights'

const completed = flightMaker()

// Real positions for the airports the tests fly between; any other code is not in the list.
const POSITIONS: Record<string, { lat: number; lon: number }> = {
  EGLL: { lat: 51.4706, lon: -0.461941 },
  EDDF: { lat: 50.0333, lon: 8.57056 },
  KJFK: { lat: 40.6398, lon: -73.7789 },
  OMDB: { lat: 25.2528, lon: 55.3644 }
}
const PLACE: SuggestionPlace = { coords: (icao) => POSITIONS[icao] ?? null, fleetAirport: null }

/** The suggestions for a logbook, with the test's airport list and no fleet airport unless one is given. */
function suggest(
  flights: Parameters<typeof buildSuggestions>[0],
  place: Partial<SuggestionPlace> = {}
): ReturnType<typeof buildSuggestions> {
  return buildSuggestions(flights, { ...PLACE, ...place })
}

describe('buildSuggestions', () => {
  it('has nothing to say for an empty logbook', () => {
    expect(suggest([])).toEqual({ from: null, fromPosition: null, suggestions: [] })
  })

  it('takes the current airport from the newest flight’s arrival and ranks where it has gone from there, most flown first', () => {
    const result = suggest([
      completed({
        depIcao: 'EGLL',
        arrIcao: 'EDDF',
        blockMinutes: 90,
        actualInUtc: '2026-01-01T10:00:00.000Z'
      }),
      completed({
        depIcao: 'EGLL',
        arrIcao: 'EDDF',
        blockMinutes: 100,
        actualInUtc: '2026-02-01T10:00:00.000Z'
      }),
      completed({
        depIcao: 'EGLL',
        arrIcao: 'KJFK',
        blockMinutes: 480,
        actualInUtc: '2026-03-01T10:00:00.000Z'
      }),
      completed({
        depIcao: 'EDDF',
        arrIcao: 'OMDB',
        blockMinutes: 400,
        actualInUtc: '2026-03-05T10:00:00.000Z'
      }),
      completed({
        depIcao: 'KJFK',
        arrIcao: 'EGLL',
        blockMinutes: 420,
        actualInUtc: '2026-04-01T10:00:00.000Z'
      })
    ])
    expect(result.from).toBe('EGLL')
    expect(result.fromPosition).toEqual(POSITIONS.EGLL)
    expect(result.suggestions).toEqual([
      { icao: 'EDDF', flights: 2, averageBlockMinutes: 95, lastFlownUtc: '2026-02-01T10:00:00.000Z' },
      { icao: 'KJFK', flights: 1, averageBlockMinutes: 480, lastFlownUtc: '2026-03-01T10:00:00.000Z' }
    ])
  })

  it('breaks a tie by the most recent, then by the code, and offers at most three', () => {
    const result = suggest([
      completed({ depIcao: 'EGLL', arrIcao: 'OMDB', actualInUtc: '2026-01-01T10:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-02-01T10:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'KJFK', actualInUtc: '2026-02-01T10:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EGCC', actualInUtc: '2026-01-15T10:00:00.000Z' }),
      completed({ depIcao: 'EDDF', arrIcao: 'EGLL', actualInUtc: '2026-05-01T10:00:00.000Z' })
    ])
    expect(result.suggestions.map((s) => s.icao)).toEqual(['EDDF', 'KJFK', 'EGCC'])
  })

  it('never suggests where the pilot already is, and ignores flights from other airports', () => {
    const result = suggest([
      completed({ depIcao: 'EGLL', arrIcao: 'EGLL', actualInUtc: '2026-01-01T10:00:00.000Z' }),
      completed({ depIcao: 'KJFK', arrIcao: 'OMDB', actualInUtc: '2026-02-01T10:00:00.000Z' }),
      completed({ depIcao: 'OMDB', arrIcao: 'EGLL', actualInUtc: '2026-03-01T10:00:00.000Z' })
    ])
    expect(result).toEqual({ from: 'EGLL', fromPosition: POSITIONS.EGLL, suggestions: [] })
  })

  it('leaves the average out when no flight to a place has a block time', () => {
    const result = suggest([
      completed({
        depIcao: 'EGLL',
        arrIcao: 'EDDF',
        blockMinutes: null,
        actualInUtc: '2026-01-01T10:00:00.000Z'
      }),
      completed({
        depIcao: 'EGLL',
        arrIcao: 'EDDF',
        blockMinutes: 0,
        actualInUtc: '2026-02-01T10:00:00.000Z'
      }),
      completed({ depIcao: 'EDDF', arrIcao: 'EGLL', actualInUtc: '2026-03-01T10:00:00.000Z' })
    ])
    expect(result.suggestions).toEqual([
      { icao: 'EDDF', flights: 2, averageBlockMinutes: null, lastFlownUtc: '2026-02-01T10:00:00.000Z' }
    ])
  })

  it('ranks an undated flight below a dated one, and the later entry first when two share a date', () => {
    const sameDate = '2026-05-01T10:00:00.000Z'
    const first = completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: sameDate })
    const second = completed({ depIcao: 'EGLL', arrIcao: 'KJFK', actualInUtc: sameDate })
    const undated = completed({ depIcao: 'EGLL', arrIcao: 'OMDB', actualInUtc: null })
    expect(suggest([second, first, undated]).from).toBe('KJFK')
    expect(suggest([undated]).from).toBe('OMDB')
  })

  it('takes the fleet’s current airport for an empty logbook, and has no position for an airport not in the list', () => {
    expect(suggest([], { fleetAirport: 'EGLL' })).toEqual({
      from: 'EGLL',
      fromPosition: POSITIONS.EGLL,
      suggestions: []
    })
    expect(suggest([], { fleetAirport: 'XXXX' })).toEqual({
      from: 'XXXX',
      fromPosition: null,
      suggestions: []
    })
  })

  it('goes by the newest flight, not the fleet, once there is one', () => {
    const result = suggest(
      [completed({ depIcao: 'EGLL', arrIcao: 'KJFK', actualInUtc: '2026-01-01T10:00:00.000Z' })],
      {
        fleetAirport: 'OMDB'
      }
    )
    expect(result.from).toBe('KJFK')
  })
})

describe('fleetCurrentAirport', () => {
  it('takes the first aircraft in service that has a current airport', () => {
    expect(
      fleetCurrentAirport([
        { id: 3, currentIcao: 'kjfk ', retiredAt: null },
        { id: 1, currentIcao: 'EGLL', retiredAt: '2026-01-01T00:00:00.000Z' },
        { id: 2, currentIcao: null, retiredAt: null },
        { id: 4, currentIcao: 'OMDB', retiredAt: null }
      ])
    ).toBe('KJFK')
  })

  it('has none for an empty fleet or one with no current airports', () => {
    expect(fleetCurrentAirport([])).toBeNull()
    expect(fleetCurrentAirport([{ id: 1, currentIcao: '  ', retiredAt: null }])).toBeNull()
  })
})
