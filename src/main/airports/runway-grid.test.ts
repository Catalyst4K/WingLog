import { describe, expect, it } from 'vitest'
import { METRES_PER_NM } from '@shared/geo'
import { buildRunwayGrid, nearestRunwayEnd } from './runway-grid'
import { nearestVendoredRunway } from './nearest-runway'

const ENDS = [
  { icao: 'EGLL', lat: 51.4775, lon: -0.4614 },
  { icao: 'EGLL', lat: 51.4649, lon: -0.4343 },
  { icao: 'EGKK', lat: 51.1481, lon: -0.1903 },
  { icao: 'NO-POSITION', lat: Number.NaN, lon: 0 }
]
const GRID = buildRunwayGrid(ENDS)

describe('nearestRunwayEnd', () => {
  it('finds the nearest end and its distance', () => {
    const found = nearestRunwayEnd(GRID, 51.4775, -0.45)
    expect(found?.icao).toBe('EGLL')
    expect(found?.distanceM).toBeGreaterThan(700)
    expect(found?.distanceM).toBeLessThan(900)
  })

  it('picks the closer airport of two within range', () => {
    expect(nearestRunwayEnd(GRID, 51.2, -0.2)?.icao).toBe('EGKK')
    expect(nearestRunwayEnd(GRID, 51.45, -0.4)?.icao).toBe('EGLL')
  })

  it('is null beyond the range, 60 nm by default', () => {
    expect(nearestRunwayEnd(GRID, 52.6, -0.4)).toBeNull()
    expect(nearestRunwayEnd(GRID, 51.4775, -0.45, 0.2)).toBeNull()
  })

  it('leaves out an end with no position, and answers null for a loading position', () => {
    expect(buildRunwayGrid([ENDS[3]]).cells.size).toBe(0)
    expect(nearestRunwayEnd(GRID, 0, 90)).toBeNull()
  })

  it('looks across the 180th meridian: an aircraft at 179.95 E finds a runway end at 179.95 W, 6 nm away', () => {
    const grid = buildRunwayGrid([{ icao: 'NFFN', lat: -17.75, lon: -179.95 }])
    const found = nearestRunwayEnd(grid, -17.75, 179.95)
    expect(found?.icao).toBe('NFFN')
    expect(found!.distanceM / METRES_PER_NM).toBeCloseTo(5.7, 0)
    // And the other way round, and a runway end stored with a longitude past 180.
    expect(
      nearestRunwayEnd(buildRunwayGrid([{ icao: 'NFFN', lat: -17.75, lon: 179.95 }]), -17.75, -179.95)?.icao
    ).toBe('NFFN')
    expect(
      nearestRunwayEnd(buildRunwayGrid([{ icao: 'NFFN', lat: -17.75, lon: 180.05 }]), -17.75, 179.95)?.icao
    ).toBe('NFFN')
  })

  it('looks across more cells at high latitude, where a degree of longitude is short', () => {
    const grid = buildRunwayGrid([{ icao: 'ENBR', lat: 78.2, lon: 15.5 }])
    // 40 nm east at 78.2 N is about 3.3 degrees of longitude.
    const lon = 15.5 + 40 / 60 / Math.cos((78.2 * Math.PI) / 180)
    const found = nearestRunwayEnd(grid, 78.2, lon)
    expect(found?.icao).toBe('ENBR')
    expect(found!.distanceM / METRES_PER_NM).toBeCloseTo(40, 0)
  })
})

describe('nearestVendoredRunway', () => {
  it('finds Heathrow from a position over the field, and nothing in the middle of the Pacific', () => {
    expect(nearestVendoredRunway(51.47, -0.45)?.icao).toBe('EGLL')
    expect(nearestVendoredRunway(0, -140)).toBeNull()
  })
})
