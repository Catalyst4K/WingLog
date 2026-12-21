/** Test support for Home and the Stats tab: the stats of an empty logbook and of a small one. Used only by tests. */

import type {
  Aircraft,
  Flight,
  HomeRecords,
  HomeStats,
  LandingWithDetails,
  LogbookFlight,
  RouteMap
} from '@shared/ipc'

const NO_RECORDS: HomeRecords = {
  mostFlownRoute: null,
  longestFlight: null,
  favouriteType: null,
  mostFlownAircraft: null,
  mostVisitedAirport: null,
  countriesVisited: null,
  firstFlight: null,
  busiestMonth: null,
  smoothestLanding: null
}

/**
 * The twelve months to 2026-12, oldest first, with the flights given (zeros elsewhere).
 *
 * @param flights Flights by month (YYYY-MM).
 * @returns The months.
 */
function months(flights: Record<string, number> = {}): HomeStats['months'] {
  return Array.from({ length: 12 }, (_, i) => {
    const month = `2026-${String(i + 1).padStart(2, '0')}`
    return { month, flights: flights[month] ?? 0 }
  })
}

/** An empty logbook's stats: every total at zero, no record. */
export const EMPTY_HOME_STATS: HomeStats = {
  totals: { flights: 0, blockMinutes: 0, distanceM: 0, airports: 0, aircraft: 0, countries: 0 },
  records: NO_RECORDS,
  flightsWithLanding: 0,
  months: months(),
  topRoutes: [],
  topTypes: [],
  typeCount: 0
}

/** An empty route map. */
export const EMPTY_ROUTE_MAP: RouteMap = { routes: [], skippedRoutes: 0 }

/** A small logbook's stats: four flights between London, Hong Kong and Singapore, with every record. */
export const HOME_STATS: HomeStats = {
  totals: {
    flights: 4,
    blockMinutes: 2_105,
    distanceM: 16_960 * 1852,
    airports: 3,
    aircraft: 2,
    countries: 3
  },
  records: {
    mostFlownRoute: { depIcao: 'EGLL', arrIcao: 'VHHH', flights: 2 },
    longestFlight: {
      flightId: 3,
      flightNumber: 'BAW31',
      depIcao: 'EGLL',
      arrIcao: 'VHHH',
      dateUtc: '2026-11-02T06:10:00.000Z',
      blockMinutes: 742
    },
    favouriteType: { icaoType: 'A35K', flights: 3 },
    mostFlownAircraft: { registration: 'G-XWBS', icaoType: 'A35K', flights: 3 },
    mostVisitedAirport: { icao: 'VHHH', visits: 4 },
    countriesVisited: { count: 3, codes: ['GB', 'HK', 'SG'] },
    firstFlight: {
      flightId: 1,
      flightNumber: 'BAW224',
      depIcao: 'EGLL',
      arrIcao: 'VHHH',
      dateUtc: '2026-10-19T08:00:00.000Z'
    },
    busiestMonth: { month: '2026-11', flights: 2 },
    smoothestLanding: {
      flightId: 4,
      flightNumber: 'CPX5',
      depIcao: 'VHHH',
      arrIcao: 'WSSS',
      dateUtc: '2026-12-17T10:40:00.000Z',
      // -88 fpm
      verticalSpeedMs: -0.447
    }
  },
  flightsWithLanding: 2,
  months: months({ '2026-10': 1, '2026-11': 2, '2026-12': 1 }),
  topRoutes: [
    { depIcao: 'EGLL', arrIcao: 'VHHH', flights: 2 },
    { depIcao: 'VHHH', arrIcao: 'WSSS', flights: 1 }
  ],
  topTypes: [
    { icaoType: 'A35K', flights: 3 },
    { icaoType: 'A320', flights: 1 }
  ],
  typeCount: 2
}

/** The route map of that logbook. */
export const ROUTE_MAP: RouteMap = {
  routes: [
    {
      a: { icao: 'EGLL', lat: 51.4706, lon: -0.461941 },
      b: { icao: 'VHHH', lat: 22.3089, lon: 113.915 },
      flights: 3,
      lastFlownUtc: '2026-11-20T06:10:00.000Z'
    },
    {
      a: { icao: 'VHHH', lat: 22.3089, lon: 113.915 },
      b: { icao: 'WSSS', lat: 1.35019, lon: 103.994 },
      flights: 1,
      lastFlownUtc: '2026-12-17T10:40:00.000Z'
    }
  ],
  skippedRoutes: 0
}

/**
 * An aircraft in the fleet: an A350-1000 of British Airways at Hong Kong.
 *
 * @param overrides Fields to change.
 * @returns The aircraft.
 */
export function makeAircraft(overrides: Partial<Aircraft> = {}): Aircraft {
  return {
    id: 1,
    registration: 'G-XWBS',
    icaoType: 'A35K',
    operator: 'British Airways',
    operatorIata: 'BA',
    operatorIcao: 'BAW',
    simbriefAirframeId: null,
    simbriefType: null,
    simbriefAirframeDeveloper: null,
    simbriefAirframeEngines: null,
    simbriefAirframeRegistration: null,
    currentIcao: 'VHHH',
    createdAt: '2026-01-01T00:00:00.000Z',
    replacedByAircraftId: null,
    retiredAt: null,
    photoThumbnailUrl: null,
    photoUrl: null,
    customPhoto: null,
    planespottersPhotoUrl: null,
    planespottersPhotographer: null,
    planespottersPageUrl: null,
    airlineId: null,
    ...overrides
  }
}

/**
 * A flight: London to Hong Kong, completed, 12:22 block.
 *
 * @param overrides Fields to change.
 * @returns The flight.
 */
export function makeFlight(overrides: Partial<Flight> = {}): Flight {
  return {
    id: 3,
    aircraftId: 1,
    simRegistration: null,
    simIcaoType: null,
    simTitle: null,
    status: 'completed',
    flightNumber: 'BAW31',
    depIcao: 'EGLL',
    arrIcao: 'VHHH',
    altnIcao: null,
    routeString: null,
    cruiseAltM: null,
    schedOutUtc: null,
    schedInUtc: null,
    actualOutUtc: '2026-12-16T18:00:00.000Z',
    actualOffUtc: '2026-12-16T18:20:00.000Z',
    actualOnUtc: '2026-12-17T06:10:00.000Z',
    actualInUtc: '2026-12-17T06:22:00.000Z',
    blockMinutes: 742,
    airMinutes: 710,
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
    ofpJson: null,
    simVersion: null,
    createdAt: '2026-12-16T17:00:00.000Z',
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
    goAroundsJson: null,
    airlineId: null,
    ...overrides
  }
}

/**
 * The same as a Logbook list row.
 *
 * @param overrides Fields to change.
 * @returns The row.
 */
export function makeLogbookFlight(overrides: Partial<LogbookFlight> = {}): LogbookFlight {
  const flight: Partial<Flight> = makeFlight(overrides)
  delete flight.ofpJson
  return { ...(flight as Omit<Flight, 'ofpJson'>), hasOfp: false, ...overrides }
}

/**
 * A touchdown on VHHH 07R at 0.72 m/s down (about 142 fpm).
 *
 * @param overrides Fields to change.
 * @returns The touchdown.
 */
export function makeLanding(overrides: Partial<LandingWithDetails> = {}): LandingWithDetails {
  return {
    id: 1,
    flightId: 3,
    seq: 1,
    icao: 'VHHH',
    touchdownTsUtc: '2026-12-17T06:10:00.000Z',
    verticalSpeedMs: -0.7214,
    gForce: 1.1,
    pitchDeg: 3,
    bankDeg: 0,
    headingTrueDeg: 69,
    indicatedAirspeedMs: 72,
    groundSpeedMs: 72,
    windSpeedMs: 4,
    windDirectionDeg: 60,
    headwindMs: 4,
    crosswindMs: 0.5,
    crabDeg: 0,
    runwayIdent: '07R',
    distanceFromThresholdM: 420,
    centrelineOffsetM: 1,
    flapSetting: 3,
    touchdownSource: 'derived',
    runwaySource: 'database',
    runway: null,
    score: null,
    ...overrides
  }
}
