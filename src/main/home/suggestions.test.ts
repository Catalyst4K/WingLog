import { describe, expect, it } from 'vitest'
import { buildSuggestions } from './suggestions'
import { flightMaker } from './test-flights'

const completed = flightMaker()

describe('buildSuggestions', () => {
  it('has nothing to say for an empty logbook', () => {
    expect(buildSuggestions([])).toEqual({ from: null, suggestions: [] })
  })

  it('takes the current airport from the newest flight’s arrival and ranks where it has gone from there, most flown first', () => {
    const result = buildSuggestions([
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
    expect(result.suggestions).toEqual([
      { icao: 'EDDF', flights: 2, averageBlockMinutes: 95, lastFlownUtc: '2026-02-01T10:00:00.000Z' },
      { icao: 'KJFK', flights: 1, averageBlockMinutes: 480, lastFlownUtc: '2026-03-01T10:00:00.000Z' }
    ])
  })

  it('breaks a tie by the most recent, then by the code, and offers at most three', () => {
    const result = buildSuggestions([
      completed({ depIcao: 'EGLL', arrIcao: 'OMDB', actualInUtc: '2026-01-01T10:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: '2026-02-01T10:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'KJFK', actualInUtc: '2026-02-01T10:00:00.000Z' }),
      completed({ depIcao: 'EGLL', arrIcao: 'EGCC', actualInUtc: '2026-01-15T10:00:00.000Z' }),
      completed({ depIcao: 'EDDF', arrIcao: 'EGLL', actualInUtc: '2026-05-01T10:00:00.000Z' })
    ])
    expect(result.suggestions.map((s) => s.icao)).toEqual(['EDDF', 'KJFK', 'EGCC'])
  })

  it('never suggests where the pilot already is, and ignores flights from other airports', () => {
    const result = buildSuggestions([
      completed({ depIcao: 'EGLL', arrIcao: 'EGLL', actualInUtc: '2026-01-01T10:00:00.000Z' }),
      completed({ depIcao: 'KJFK', arrIcao: 'OMDB', actualInUtc: '2026-02-01T10:00:00.000Z' }),
      completed({ depIcao: 'OMDB', arrIcao: 'EGLL', actualInUtc: '2026-03-01T10:00:00.000Z' })
    ])
    expect(result).toEqual({ from: 'EGLL', suggestions: [] })
  })

  it('leaves the average out when no flight to a place has a block time', () => {
    const result = buildSuggestions([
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
    expect(buildSuggestions([second, first, undated]).from).toBe('KJFK')
    expect(buildSuggestions([undated]).from).toBe('OMDB')
  })
})
