import { describe, expect, it } from 'vitest'
import { DEFAULT_CENTRE } from '../globe/globe-geometry'
import { fleetAirportCodes, fleetGlobeInputs } from './fleet-globe'

const VHHH = { icao: 'VHHH', lat: 22.3089, lon: 113.915 }
const RPLL = { icao: 'RPLL', lat: 14.5086, lon: 121.0198 }

describe('fleetGlobeInputs', () => {
  it('labels the focused registration and leaves other airports quiet, rings the one the list rests on, and opens on the middle of the fleet', () => {
    const inputs = fleetGlobeInputs(
      [
        { registration: 'B-HSL', icao: 'VHHH' },
        { registration: 'B-HNR', icao: 'RPLL' },
        { registration: 'G-XWBS', icao: 'VHHH' }
      ],
      [VHHH, RPLL],
      'VHHH',
      'G-XWBS'
    )
    expect(inputs.airports).toEqual([
      { position: [VHHH.lon, VHHH.lat], label: 'VHHH\nG-XWBS +1', isCurrent: true, shared: true },
      { position: [RPLL.lon, RPLL.lat], label: null, isCurrent: false, shared: false }
    ])
    // Two aircraft at Hong Kong and one at Manila: the middle sits nearer Hong Kong.
    const [lon, lat] = inputs.openingCentre
    expect(lon).toBeGreaterThan(113.9)
    expect(lon).toBeLessThan(118.5)
    expect(lat).toBeGreaterThan(18.4)
  })

  it('prioritises the focused registration even at a shared hub', () => {
    const many = ['B-1', 'B-2', 'B-3', 'B-4', 'B-5'].map((registration) => ({ registration, icao: 'VHHH' }))
    expect(fleetGlobeInputs(many, [VHHH], null).airports[0]).toMatchObject({ label: null, shared: true })
    expect(fleetGlobeInputs(many, [VHHH], 'VHHH', 'B-5').airports[0].label).toBe('VHHH\nB-5 +4')
  })

  it('leaves out an aircraft with no airport and an airport with no position, and opens on the default view with none', () => {
    const inputs = fleetGlobeInputs(
      [
        { registration: 'G-NONE', icao: null },
        { registration: 'G-LOST', icao: 'ZZZZ' }
      ],
      [VHHH],
      null
    )
    expect(inputs.airports).toEqual([])
    expect(inputs.openingCentre).toEqual(DEFAULT_CENTRE)
  })
})

describe('fleetAirportCodes', () => {
  it('leaves out ZZZZ, the unknown airport, which has no place on the globe and is not an airport to count', () => {
    expect(
      fleetAirportCodes([
        { registration: 'G-ONE', icao: 'ZZZZ' },
        { registration: 'G-TWO', icao: 'EGLL' }
      ])
    ).toEqual(['EGLL'])
  })

  it('gives each airport once, sorted, leaving out aircraft with none', () => {
    expect(
      fleetAirportCodes([
        { registration: 'B-HSL', icao: 'VHHH' },
        { registration: 'G-NONE', icao: null },
        { registration: 'B-HNR', icao: 'RPLL' },
        { registration: 'G-XWBS', icao: 'VHHH' }
      ])
    ).toEqual(['RPLL', 'VHHH'])
  })
})
