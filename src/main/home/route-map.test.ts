import { describe, expect, it } from 'vitest'
import { buildRouteMap } from './route-map'
import { flightMaker, TEST_AIRPORTS } from './test-flights'

const completed = flightMaker()

describe('buildRouteMap', () => {
  it('puts A to B and B to A on one line, with the flights counted together and the newest date', () => {
    const { routes, skippedRoutes } = buildRouteMap(
      [
        completed({ depIcao: 'EGLL', arrIcao: 'KJFK', actualInUtc: '2026-03-01T10:00:00.000Z' }),
        completed({ depIcao: 'KJFK', arrIcao: 'EGLL', actualInUtc: '2026-03-08T20:00:00.000Z' }),
        completed({ depIcao: 'EGLL', arrIcao: 'KJFK', actualInUtc: '2026-02-01T10:00:00.000Z' })
      ],
      TEST_AIRPORTS
    )
    expect(skippedRoutes).toBe(0)
    expect(routes).toEqual([
      {
        a: { icao: 'EGLL', lat: 51.4706, lon: -0.4619 },
        b: { icao: 'KJFK', lat: 40.6398, lon: -73.7789 },
        flights: 3,
        lastFlownUtc: '2026-03-08T20:00:00.000Z'
      }
    ])
  })

  it('leaves out a flight that landed where it left, which has no line', () => {
    const { routes, skippedRoutes } = buildRouteMap(
      [completed({ depIcao: 'VHHH', arrIcao: 'VHHH' }), completed({ depIcao: 'EGLL', arrIcao: 'EDDF' })],
      TEST_AIRPORTS
    )
    expect(routes.map((r) => `${r.a.icao}-${r.b.icao}`)).toEqual(['EDDF-EGLL'])
    expect(skippedRoutes).toBe(0)
  })

  it('leaves out and counts a pair with an airport that is not in the list, without failing', () => {
    const { routes, skippedRoutes } = buildRouteMap(
      [
        completed({ depIcao: 'EGLL', arrIcao: 'ZZZZ' }),
        completed({ depIcao: 'ZZZZ', arrIcao: 'EGLL' }),
        completed({ depIcao: 'EGLL', arrIcao: 'OMDB' })
      ],
      TEST_AIRPORTS
    )
    expect(routes.map((r) => r.b.icao)).toEqual(['OMDB'])
    expect(skippedRoutes).toBe(1)
  })

  it('lists the most flown first, ties by the airport codes', () => {
    const { routes } = buildRouteMap(
      [
        completed({ depIcao: 'EGLL', arrIcao: 'OMDB' }),
        completed({ depIcao: 'EGLL', arrIcao: 'EDDF' }),
        completed({ depIcao: 'EGLL', arrIcao: 'EGCC' }),
        completed({ depIcao: 'EGCC', arrIcao: 'EGLL' }),
        completed({ depIcao: 'KJFK', arrIcao: 'EGLL' })
      ],
      TEST_AIRPORTS
    )
    expect(routes.map((r) => [r.a.icao, r.b.icao, r.flights])).toEqual([
      ['EGCC', 'EGLL', 2],
      ['EDDF', 'EGLL', 1],
      ['EGLL', 'KJFK', 1],
      ['EGLL', 'OMDB', 1]
    ])
  })

  it('counts a flight with no usable date but gives the pair no date from it', () => {
    const { routes } = buildRouteMap(
      [
        completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: null }),
        completed({ depIcao: 'EGLL', arrIcao: 'EDDF', actualInUtc: 'not a date' })
      ],
      TEST_AIRPORTS
    )
    expect(routes[0].flights).toBe(2)
    expect(routes[0].lastFlownUtc).toBeNull()
  })

  it('is empty for an empty logbook', () => {
    expect(buildRouteMap([], TEST_AIRPORTS)).toEqual({ routes: [], skippedRoutes: 0 })
  })
})
