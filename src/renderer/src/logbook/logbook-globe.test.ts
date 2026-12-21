import { describe, expect, it } from 'vitest'
import { EMPTY_ROUTE_MAP, ROUTE_MAP } from '../home/test-home-data'
import { logbookGlobeInputs, routeCentre, routeMapPositions } from './logbook-globe'

const VHHH = [113.915, 22.3089]
const WSSS = [103.994, 1.35019]

/** Each labelled airport's label, and whether it is ringed. */
function labels(inputs: ReturnType<typeof logbookGlobeInputs>): [string | null, boolean][] {
  return inputs.airports.map((airport) => [airport.label, airport.isCurrent])
}

describe('logbookGlobeInputs', () => {
  it('draws every route flown, with no highlight before the list has been rested on', () => {
    const inputs = logbookGlobeInputs(ROUTE_MAP, null)
    expect(inputs.routes).toHaveLength(2)
    expect(inputs.highlight).toBeNull()
    expect(inputs.airports.every((airport) => !airport.isCurrent && !airport.label)).toBe(true)
  })

  it('draws the rested-on flight bold and labels both its airports, ringing neither', () => {
    const inputs = logbookGlobeInputs(ROUTE_MAP, { kind: 'route', dep: 'WSSS', arr: 'VHHH' })
    expect(inputs.highlight).toEqual({ a: WSSS, b: VHHH })
    expect(inputs.airports.filter(({ label }) => label)).toHaveLength(2)
    expect(labels(inputs)).toEqual(
      expect.arrayContaining([
        ['WSSS', false],
        ['VHHH', false]
      ])
    )
  })

  it('rings and labels the airport of the rested-on landing, with no bold route', () => {
    const inputs = logbookGlobeInputs(ROUTE_MAP, { kind: 'airport', icao: 'WSSS' })
    expect(inputs.highlight).toBeNull()
    expect(labels(inputs)).toContainEqual(['WSSS', true])
  })

  it('rings a resolved diversion landing that is outside the filed route map', () => {
    const positions = routeMapPositions(ROUTE_MAP)
    positions.set('EGCC', [-2.27, 53.35])
    const globe = logbookGlobeInputs(ROUTE_MAP, { kind: 'airport', icao: 'EGCC' }, positions)
    expect(globe.airports).toContainEqual({ position: [-2.27, 53.35], label: 'EGCC', isCurrent: true })
  })

  it('keeps the opening view whatever the list rests on, so a rest only turns the globe and never snaps it first', () => {
    const opening = logbookGlobeInputs(ROUTE_MAP, null).openingCentre
    expect(logbookGlobeInputs(ROUTE_MAP, { kind: 'airport', icao: 'WSSS' }).openingCentre).toEqual(opening)
    expect(logbookGlobeInputs(ROUTE_MAP, { kind: 'route', dep: 'EGLL', arr: 'WSSS' }).openingCentre).toEqual(
      opening
    )
  })

  it('draws no highlight for a flight whose airport is not on the map', () => {
    expect(logbookGlobeInputs(ROUTE_MAP, { kind: 'route', dep: 'VHHH', arr: 'ZZZZ' }).highlight).toBeNull()
    expect(logbookGlobeInputs(EMPTY_ROUTE_MAP, null).routes).toEqual([])
  })
})

describe('routeCentre', () => {
  it('gives the middle of a route along the great circle, and null when an airport has no position', () => {
    const positions = routeMapPositions(ROUTE_MAP)
    const [lon, lat] = routeCentre(positions, 'VHHH', 'WSSS') as [number, number]
    expect(lon).toBeCloseTo(108.9, 0)
    expect(lat).toBeCloseTo(11.8, 0)
    expect(routeCentre(positions, 'VHHH', 'ZZZZ')).toBeNull()
  })
})
