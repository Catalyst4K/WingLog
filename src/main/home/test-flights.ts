/** Test support for the Home builders: a way to make completed flights, and a small airport list. Used only by their tests. */

import type { LogbookFlight } from '@shared/ipc'
import type { AirportLookups } from './home-flights'

/** Real positions and countries for the airports the tests fly between. */
const AIRPORTS: Record<string, { lat: number; lon: number; country: string }> = {
  EGLL: { lat: 51.4706, lon: -0.4619, country: 'GB' },
  EGCC: { lat: 53.3537, lon: -2.275, country: 'GB' },
  KJFK: { lat: 40.6398, lon: -73.7789, country: 'US' },
  EDDF: { lat: 50.0333, lon: 8.5706, country: 'DE' },
  VHHH: { lat: 22.308, lon: 113.9185, country: 'HK' },
  OMDB: { lat: 25.2528, lon: 55.3644, country: 'AE' }
}

/**
 * @param icao An airport.
 * @returns Its position, or null when it is not one of the test airports.
 */
function coordsOf(icao: string): { lat: number; lon: number } | null {
  const airport = AIRPORTS[icao]
  return airport ? { lat: airport.lat, lon: airport.lon } : null
}

/**
 * @param icao An airport.
 * @returns Its country, or null when it is not one of the test airports.
 */
function countryOf(icao: string): string | null {
  return AIRPORTS[icao]?.country ?? null
}

/** The lookups over those airports; any other code is not in the list. */
export const TEST_AIRPORTS: AirportLookups = { coords: coordsOf, country: countryOf }

/** The fields a test must give a flight; the rest have a plain default. */
type FlightFields = Partial<LogbookFlight> & Pick<LogbookFlight, 'depIcao' | 'arrIcao'>

/**
 * A maker of completed flights. Each flight it makes gets the next id (1, 2, 3 ...), so a test file makes its own and its ids start over.
 *
 * @returns A function that makes a completed flight from the fields that matter to the test.
 */
export function flightMaker(): (fields: FlightFields) => LogbookFlight {
  let nextId = 1
  return (fields) => ({
    id: nextId++,
    aircraftId: null,
    simRegistration: null,
    simIcaoType: null,
    simTitle: null,
    status: 'completed',
    flightNumber: null,
    altnIcao: null,
    routeString: null,
    cruiseAltM: null,
    schedOutUtc: null,
    schedInUtc: null,
    actualOutUtc: null,
    actualOffUtc: null,
    actualOnUtc: null,
    actualInUtc: '2026-06-15T12:00:00.000Z',
    blockMinutes: 60,
    airMinutes: 50,
    fuelPlannedKg: null,
    fuelOutKg: null,
    fuelInKg: null,
    fuelBurnKg: null,
    pax: null,
    cargoKg: null,
    zfwKg: null,
    towKg: null,
    ldwKg: null,
    ofpId: null,
    simVersion: null,
    createdAt: '2026-06-15 12:00:00',
    selectedDepartureRunway: null,
    selectedSidIdent: null,
    selectedSidTransition: null,
    selectedStarIdent: null,
    selectedStarTransition: null,
    selectedApproachIdent: null,
    selectedApproachTransition: null,
    selectedArrivalIcao: null,
    onlineNetwork: null,
    onlineCallsign: null,
    airlineId: null,
    goAroundsJson: null,
    hasOfp: false,
    ...fields
  })
}
