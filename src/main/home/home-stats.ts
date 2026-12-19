/** Home's totals box and the Stats view: totals, nine records, a year of months and the top routes and types (docs home-page.md, step 1). */

import { greatCircleNm } from '@shared/geo'
import type { HomeFlightRef, HomeRecords, HomeRouteCount, HomeStats, LogbookFlight } from '@shared/ipc'
import { flightDate, isLater, monthOf, pairOf, type AirportLookups } from './home-flights'

const MONTHS_SHOWN = 12
const TOP_COUNT = 5
const FPM_PER_MS = 196.850394

/** Everything the stats are worked out from. */
export interface HomeStatsSources {
  /** The completed, not-deleted flights. */
  flights: readonly LogbookFlight[]
  /** The fleet, by id: a flight's aircraft when it has one. */
  aircraft: ReadonlyMap<number, { registration: string; icaoType: string }>
  /** Each landing recorded for a completed flight: its flight and its vertical speed (m/s, negative going down). */
  landings: readonly { flightId: number; verticalSpeedMs: number }[]
  airports: AirportLookups
  /** The moment "now" is, for the last 12 months. */
  now: Date
}

/** A tally of keys, for "the one with most": count, the newest date and the key itself decide the order. */
type Tally = Map<string, { count: number; last: string | null }>

/**
 * @param tally The tally.
 * @param key What was counted.
 * @param date When, or null.
 */
function count(tally: Tally, key: string, date: string | null): void {
  const entry = tally.get(key) ?? { count: 0, last: null }
  entry.count += 1
  if (isLater(date, entry.last)) entry.last = date
  tally.set(key, entry)
}

/**
 * @param tally The tally.
 * @returns The keys with their counts, most first; ties by the most recent, then by name.
 */
function ranked(tally: Tally): { key: string; count: number }[] {
  return [...tally.entries()]
    .sort(
      ([keyA, a], [keyB, b]) =>
        b.count - a.count ||
        (isLater(a.last, b.last) ? -1 : 0) ||
        (isLater(b.last, a.last) ? 1 : 0) ||
        keyA.localeCompare(keyB)
    )
    .map(([key, entry]) => ({ key, count: entry.count }))
}

/**
 * @param flight The flight.
 * @returns What a record names a flight by.
 */
function refOf(flight: LogbookFlight): HomeFlightRef {
  return {
    flightId: flight.id,
    flightNumber: flight.flightNumber,
    depIcao: flight.depIcao,
    arrIcao: flight.arrIcao,
    dateUtc: flightDate(flight)
  }
}

/**
 * The 12 months ending with the current one.
 *
 * @param now The moment "now" is.
 * @returns Each month as YYYY-MM, oldest first.
 */
function lastMonths(now: Date): string[] {
  const months: string[] = []
  for (let back = MONTHS_SHOWN - 1; back >= 0; back--) {
    months.push(monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString()))
  }
  return months
}

/**
 * The aircraft a flight was flown in: a fleet aircraft, or for a free flight the registration and type the sim reported.
 *
 * @param flight The flight.
 * @param aircraft The fleet.
 * @returns Its registration and type, or null when the flight names neither.
 */
function aircraftOf(
  flight: LogbookFlight,
  aircraft: HomeStatsSources['aircraft']
): { registration: string; icaoType: string | null } | null {
  const fleet = flight.aircraftId === null ? undefined : aircraft.get(flight.aircraftId)
  if (fleet) return fleet
  return flight.simRegistration
    ? { registration: flight.simRegistration, icaoType: flight.simIcaoType }
    : null
}

/**
 * @param flight A flight with a block time.
 * @param longest The longest so far, or null.
 * @returns Whether the flight is longer, or as long and later.
 */
function isLongerThan(flight: LogbookFlight, longest: LogbookFlight | null): boolean {
  if (longest === null) return true
  const minutes = flight.blockMinutes ?? 0
  const longestMinutes = longest.blockMinutes ?? 0
  return (
    minutes > longestMinutes ||
    (minutes === longestMinutes && isLater(flightDate(flight), flightDate(longest)))
  )
}

/**
 * @param sources The flights and their landings.
 * @returns How many of the flights have a landing recorded.
 */
function flightsWithLanding(sources: HomeStatsSources): number {
  const ids = new Set(sources.flights.map((flight) => flight.id))
  return new Set(sources.landings.map((landing) => landing.flightId).filter((id) => ids.has(id))).size
}

/**
 * The smoothest landing: of the landings going down, the one nearest 0 fpm.
 *
 * @param sources The flights and their landings.
 * @returns The landing with its flight, or null when no flight has a landing going down.
 */
function smoothestLanding(sources: HomeStatsSources): HomeRecords['smoothestLanding'] {
  const flightsById = new Map(sources.flights.map((flight) => [flight.id, flight]))
  let best: { flight: LogbookFlight; speedMs: number } | null = null
  for (const landing of sources.landings) {
    const flight = flightsById.get(landing.flightId)
    if (!flight || !Number.isFinite(landing.verticalSpeedMs) || landing.verticalSpeedMs > 0) continue
    const smoother = best === null || landing.verticalSpeedMs > best.speedMs
    const tie = best !== null && landing.verticalSpeedMs === best.speedMs && flight.id < best.flight.id
    if (smoother || tie) best = { flight, speedMs: landing.verticalSpeedMs }
  }
  return best && { ...refOf(best.flight), verticalSpeedFpm: Math.round(best.speedMs * FPM_PER_MS) }
}

/** Everything counted while the flights are read once. */
interface Tallies {
  airportVisits: Tally
  routes: Map<string, HomeRouteCount>
  types: Tally
  registrations: Tally
  registrationTypes: Map<string, string | null>
  /** The last 12 months, each starting at 0. */
  months: Map<string, number>
  /** Every month a flight was in, for the busiest. */
  flownMonths: Tally
  countries: Set<string>
  blockMinutes: number
  nm: number
  longest: LogbookFlight | null
  first: LogbookFlight | null
}

/**
 * Adds a flight's airports: both are visited, and each country is noted. The distance counts when both airports are in the list.
 *
 * @param tallies What is being counted.
 * @param flight The flight.
 * @param date When it landed, or null.
 * @param airports Where airports are.
 */
function tallyAirports(
  tallies: Tallies,
  flight: LogbookFlight,
  date: string | null,
  airports: AirportLookups
): void {
  count(tallies.airportVisits, flight.depIcao, date)
  count(tallies.airportVisits, flight.arrIcao, date)
  for (const icao of [flight.depIcao, flight.arrIcao]) {
    const country = airports.country(icao)
    if (country) tallies.countries.add(country)
  }
  const from = airports.coords(flight.depIcao)
  const to = airports.coords(flight.arrIcao)
  if (from && to) tallies.nm += greatCircleNm(from, to)
}

/**
 * Adds a flight to its airport pair, both directions together. A flight that lands where it left is not a route.
 *
 * @param tallies What is being counted.
 * @param flight The flight.
 */
function tallyRoute(tallies: Tallies, flight: LogbookFlight): void {
  if (flight.depIcao === flight.arrIcao) return
  const { first, second, key } = pairOf(flight.depIcao, flight.arrIcao)
  const route = tallies.routes.get(key) ?? { depIcao: first, arrIcao: second, flights: 0 }
  route.flights += 1
  tallies.routes.set(key, route)
}

/**
 * Adds a flight's aircraft and its type, when it names one.
 *
 * @param tallies What is being counted.
 * @param flight The flight.
 * @param date When it landed, or null.
 * @param fleet The fleet.
 */
function tallyAircraft(
  tallies: Tallies,
  flight: LogbookFlight,
  date: string | null,
  fleet: HomeStatsSources['aircraft']
): void {
  const plane = aircraftOf(flight, fleet)
  if (!plane) return
  count(tallies.registrations, plane.registration, date)
  tallies.registrationTypes.set(plane.registration, plane.icaoType)
  if (plane.icaoType) count(tallies.types, plane.icaoType, date)
}

/**
 * Adds a flight's date: the first flight, its month, and its place in the last 12 months.
 *
 * @param tallies What is being counted.
 * @param flight The flight.
 * @param date When it landed, or null for a flight with no date.
 */
function tallyDate(tallies: Tallies, flight: LogbookFlight, date: string | null): void {
  if (date === null) return
  if (tallies.first === null || Date.parse(date) < Date.parse(flightDate(tallies.first) ?? date))
    tallies.first = flight
  const month = monthOf(date)
  count(tallies.flownMonths, month, date)
  const shown = tallies.months.get(month)
  if (shown !== undefined) tallies.months.set(month, shown + 1)
}

/**
 * Reads the flights once.
 *
 * @param sources The flights, the fleet and the airport list.
 * @returns What was counted.
 */
function tallyFlights(sources: HomeStatsSources): Tallies {
  const tallies: Tallies = {
    airportVisits: new Map(),
    routes: new Map(),
    types: new Map(),
    registrations: new Map(),
    registrationTypes: new Map(),
    months: new Map(lastMonths(sources.now).map((month) => [month, 0])),
    flownMonths: new Map(),
    countries: new Set(),
    blockMinutes: 0,
    nm: 0,
    longest: null,
    first: null
  }
  for (const flight of sources.flights) {
    const date = flightDate(flight)
    tallies.blockMinutes += flight.blockMinutes ?? 0
    tallyAirports(tallies, flight, date, sources.airports)
    tallyRoute(tallies, flight)
    tallyAircraft(tallies, flight, date, sources.aircraft)
    tallyDate(tallies, flight, date)
    if (flight.blockMinutes !== null && flight.blockMinutes > 0 && isLongerThan(flight, tallies.longest)) {
      tallies.longest = flight
    }
  }
  return tallies
}

/**
 * The records that come from a ranking of what was counted.
 *
 * @param tallies What was counted.
 * @returns The favourite type, the most flown aircraft, the most visited airport and the busiest month.
 */
function rankedRecords(
  tallies: Tallies
): Pick<HomeRecords, 'favouriteType' | 'mostFlownAircraft' | 'mostVisitedAirport' | 'busiestMonth'> {
  const type = ranked(tallies.types)[0]
  const aircraft = ranked(tallies.registrations)[0]
  const airport = ranked(tallies.airportVisits)[0]
  const month = ranked(tallies.flownMonths)[0]
  return {
    favouriteType: type ? { icaoType: type.key, flights: type.count } : null,
    mostFlownAircraft: aircraft
      ? {
          registration: aircraft.key,
          icaoType: tallies.registrationTypes.get(aircraft.key) ?? null,
          flights: aircraft.count
        }
      : null,
    mostVisitedAirport: airport ? { icao: airport.key, visits: airport.count } : null,
    busiestMonth: month ? { month: month.key, flights: month.count } : null
  }
}

/**
 * Works out everything Home's totals box and the Stats view show.
 *
 * @param sources The flights, the fleet, the landings and the airport list.
 * @returns The stats.
 */
export function buildHomeStats(sources: HomeStatsSources): HomeStats {
  const tallies = tallyFlights(sources)
  const routeCounts = [...tallies.routes.values()].sort(
    (a, b) =>
      b.flights - a.flights || a.depIcao.localeCompare(b.depIcao) || a.arrIcao.localeCompare(b.arrIcao)
  )
  const typeRanking = ranked(tallies.types)
  const { longest, first, countries } = tallies

  return {
    totals: {
      flights: sources.flights.length,
      blockMinutes: tallies.blockMinutes,
      nm: tallies.nm,
      airports: tallies.airportVisits.size,
      aircraft: tallies.registrations.size,
      countries: countries.size
    },
    records: {
      ...rankedRecords(tallies),
      mostFlownRoute: routeCounts[0] ?? null,
      longestFlight: longest && { ...refOf(longest), blockMinutes: longest.blockMinutes ?? 0 },
      countriesVisited: countries.size > 0 ? { count: countries.size, codes: [...countries].sort() } : null,
      firstFlight: first && refOf(first),
      smoothestLanding: smoothestLanding(sources)
    },
    flightsWithLanding: flightsWithLanding(sources),
    months: [...tallies.months.entries()].map(([month, flights]) => ({ month, flights })),
    topRoutes: routeCounts.slice(0, TOP_COUNT),
    topTypes: typeRanking.slice(0, TOP_COUNT).map((entry) => ({ icaoType: entry.key, flights: entry.count })),
    typeCount: typeRanking.length
  }
}
