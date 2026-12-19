import { describe, expect, it } from 'vitest'
import { DEFAULT_CENTRE } from '../globe/globe-geometry'
import {
  NARROW_MAX_RADIUS_PX,
  PANE_INSET_PX,
  PANE_WIDTH_PX,
  homeGlobeInputs,
  narrowLayout,
  wideLayout
} from './home-globe'
import { EMPTY_ROUTE_MAP, ROUTE_MAP } from './test-home-data'

const VHHH = { lat: 22.3089, lon: 113.915 }
const EGLL = { lat: 51.4706, lon: -0.461941 }

describe('homeGlobeInputs', () => {
  it('draws each route once, with its flights, and every airport on them', () => {
    const inputs = homeGlobeInputs(ROUTE_MAP, { icao: 'WSSS', position: { lat: 1.35019, lon: 103.994 } })
    expect(inputs.routes).toEqual([
      { a: [EGLL.lon, EGLL.lat], b: [VHHH.lon, VHHH.lat], flights: 3 },
      { a: [VHHH.lon, VHHH.lat], b: [103.994, 1.35019], flights: 1 }
    ])
    expect(inputs.airports).toHaveLength(3)
    // Three airports: all labelled; Singapore, where the pilot is, ringed.
    expect(inputs.airports.map((a) => [a.label, a.isCurrent])).toEqual([
      ['EGLL', false],
      ['VHHH', false],
      ['WSSS', true]
    ])
  })

  it('labels only the five most visited airports, and the current one', () => {
    const many = {
      routes: ['EDDF', 'LFPG', 'EHAM', 'LEMD', 'LIRF', 'KJFK'].map((icao, i) => ({
        a: { icao: 'EGLL', ...EGLL },
        b: { icao, lat: 40 + i, lon: i },
        flights: 6 - i,
        lastFlownUtc: null
      })),
      skippedRoutes: 0
    }
    const labelled = (current: string | null) =>
      homeGlobeInputs(many, current ? { icao: current, position: null } : null)
        .airports.filter((a) => a.label)
        .map((a) => a.label)
    expect(labelled(null)).toEqual(['EGLL', 'EDDF', 'LFPG', 'EHAM', 'LEMD'])
    expect(labelled('KJFK')).toEqual(['EGLL', 'EDDF', 'LFPG', 'EHAM', 'LEMD', 'KJFK'])
  })

  it('opens between the current airport and the middle of the logbook, leaning towards where the flights are', () => {
    const [lon, lat] = homeGlobeInputs(ROUTE_MAP, { icao: 'VHHH', position: VHHH }).openingCentre
    expect(lon).toBeGreaterThan(60)
    expect(lon).toBeLessThan(VHHH.lon)
    expect(Math.abs(lat)).toBeLessThanOrEqual(35)
  })

  it('turns an empty logbook to the current airport, marked, and to 0°E 30°N without one', () => {
    const atHeathrow = homeGlobeInputs(EMPTY_ROUTE_MAP, { icao: 'EGLL', position: EGLL })
    expect(atHeathrow.routes).toEqual([])
    expect(atHeathrow.airports).toEqual([{ position: [EGLL.lon, EGLL.lat], label: 'EGLL', isCurrent: true }])
    expect(atHeathrow.openingCentre).toEqual([EGLL.lon, 35])
    expect(homeGlobeInputs(EMPTY_ROUTE_MAP, null)).toEqual({
      routes: [],
      airports: [],
      openingCentre: DEFAULT_CENTRE
    })
    // An airport the bundled list doesn't have: nothing to mark, nowhere to turn to.
    expect(homeGlobeInputs(EMPTY_ROUTE_MAP, { icao: 'XXXX', position: null }).openingCentre).toEqual(
      DEFAULT_CENTRE
    )
  })
})

describe('where the globe sits', () => {
  it('in a wide window, as on board 02: its right edge just under the pane, the pane covering only the rim', () => {
    const { cx, cy, r } = wideLayout(1280, 824)
    const paneLeft = 1280 - PANE_INSET_PX - PANE_WIDTH_PX
    expect(r).toBeCloseTo(399.6, 1)
    expect(cx + r).toBeCloseTo(paneLeft + 6, 6)
    expect(cy).toBeCloseTo(445, 0)
  })

  it('in a wide but short window, smaller; in a wide but slim one, kept clear of the left edge', () => {
    expect(wideLayout(1280, 500).r).toBeCloseTo(242.5, 1)
    const slim = wideLayout(900, 900)
    expect(slim.cx - slim.r).toBeCloseTo(16, 6)
  })

  it('in a narrow window, centred at the top, at most 270 px across its radius', () => {
    expect(narrowLayout(760)).toEqual({ cx: 380, cy: 24 + NARROW_MAX_RADIUS_PX, r: NARROW_MAX_RADIUS_PX })
    expect(narrowLayout(400)).toEqual({ cx: 200, cy: 204, r: 180 })
  })
})
