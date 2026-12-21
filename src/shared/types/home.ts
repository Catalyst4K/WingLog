/** What Home and the Logbook's Stats view read about the whole logbook (docs home-page.md, step 1). All of it is worked out in the main process. */

/** An airport as the route map and the records name it: its ICAO code and where it is. */
export interface RouteMapAirport {
  icao: string
  lat: number
  lon: number
}

/** One line on the globe: an airport pair, both directions together. `a` sorts before `b`, so a pair has one shape. */
export interface RouteMapEntry {
  a: RouteMapAirport
  b: RouteMapAirport
  /** Completed flights over the pair, in either direction. */
  flights: number
  /** When the newest of them landed, or null when none has a date. */
  lastFlownUtc: string | null
}

/** Every distinct airport pair among the completed flights, for the globe. */
export interface RouteMap {
  /** Most flown first; ties by the pair's ICAO codes. */
  routes: RouteMapEntry[]
  /** Pairs left out because an airport is not in the bundled list. Not an error: they still count in the totals. */
  skippedRoutes: number
}

/** An airport pair, both directions together (`depIcao` sorts before `arrIcao`), with how often it was flown. */
export interface HomeRouteCount {
  depIcao: string
  arrIcao: string
  flights: number
}

/** A flight a record names, with what the Stats view needs to open it. */
export interface HomeFlightRef {
  flightId: number
  flightNumber: string | null
  depIcao: string
  arrIcao: string
  /** When it landed, or null for an imported flight with no date. */
  dateUtc: string | null
}

/** The nine records of the Stats view. Each is null when the logbook cannot give it yet. */
export interface HomeRecords {
  /** Home shows it only when `flights` is 2 or more; the Stats view shows it with its count. */
  mostFlownRoute: HomeRouteCount | null
  longestFlight: (HomeFlightRef & { blockMinutes: number }) | null
  favouriteType: { icaoType: string; flights: number } | null
  /** By registration. */
  mostFlownAircraft: { registration: string; icaoType: string | null; flights: number } | null
  /** Arrivals plus departures. */
  mostVisitedAirport: { icao: string; visits: number } | null
  /** Countries of the airports flown from or to; `codes` are ISO codes, sorted. */
  countriesVisited: { count: number; codes: string[] } | null
  firstFlight: HomeFlightRef | null
  /** `month` is YYYY-MM. */
  busiestMonth: { month: string; flights: number } | null
  /** The landing nearest 0 going down, in metres a second (negative); the renderer shows it in fpm. */
  smoothestLanding: (HomeFlightRef & { verticalSpeedMs: number }) | null
}

/** Home's totals box and the whole Stats view, in one call. */
export interface HomeStats {
  totals: {
    flights: number
    blockMinutes: number
    /** Great circle, departure to arrival, in metres (the UI shows nautical miles). */
    distanceM: number
    airports: number
    aircraft: number
    countries: number
  }
  records: HomeRecords
  /** How many completed flights have a landing recorded (the smoothest landing's caveat). */
  flightsWithLanding: number
  /** The last 12 months, oldest first, the current month last; a month with no flights is 0. `month` is YYYY-MM. */
  months: { month: string; flights: number }[]
  /** Up to five. */
  topRoutes: HomeRouteCount[]
  /** Up to five. */
  topTypes: { icaoType: string; flights: number }[]
  /** How many types have been flown, of which `topTypes` shows five. */
  typeCount: number
}

/** A place to fly next. */
export interface FlightSuggestion {
  icao: string
  /** How often it has been flown to from here. */
  flights: number
  /** The average block time of those flights, or null when none has one. */
  averageBlockMinutes: number | null
  lastFlownUtc: string | null
}

/** Where the pilot is, and where they usually go from there. */
export interface FlightSuggestions {
  /** The arrival airport of the newest completed flight; for an empty logbook, a fleet aircraft's current airport; else null. */
  from: string | null
  /** Where `from` is, or null when there is none or it is not in the bundled airport list. */
  fromPosition: { lat: number; lon: number } | null
  /** At most three, most flown first; empty when there is none. */
  suggestions: FlightSuggestion[]
}

/** The page the app opens on: Home, unless a flight is planned or in progress, when it is Track. */
export type StartPage = 'home' | 'track'
