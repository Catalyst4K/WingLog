/** What the Home builders share: the airport lookups they are given, the date of a flight, and an airport pair as one key. */

import type { LogbookFlight } from '@shared/ipc'

/** Where an airport is. */
export interface LatLon {
  lat: number
  lon: number
}

/** The two things the builders ask the bundled airport list, passed in so a test can use a small list of its own. */
export interface AirportLookups {
  /** An airport's position, or null when it is not in the list. */
  coords: (icao: string) => LatLon | null
  /** An airport's ISO country code, or null when it is not in the list or has none. */
  country: (icao: string) => string | null
}

/**
 * When a flight landed: the in-block time, or the touchdown or off-block time of one that never recorded it (an imported flight).
 *
 * @param flight The completed flight.
 * @returns An ISO date-time, or null when the flight has none that reads as a date.
 */
export function flightDate(flight: LogbookFlight): string | null {
  for (const candidate of [flight.actualInUtc, flight.actualOnUtc, flight.actualOutUtc]) {
    if (candidate && !Number.isNaN(Date.parse(candidate))) return candidate
  }
  return null
}

/**
 * The month a date falls in.
 *
 * @param isoDate A date-time that reads as a date.
 * @returns The month as YYYY-MM, in UTC.
 */
export function monthOf(isoDate: string): string {
  return new Date(isoDate).toISOString().slice(0, 7)
}

/**
 * An airport pair as one key, the same whichever way it was flown.
 *
 * @param a One airport.
 * @param b The other.
 * @returns The two ICAO codes in order, and a key for a map.
 */
export function pairOf(a: string, b: string): { first: string; second: string; key: string } {
  const [first, second] = a <= b ? [a, b] : [b, a]
  return { first, second, key: `${first}-${second}` }
}

/**
 * Whether `candidate` is a later date than `current`, for keeping the newest of several.
 *
 * @param candidate A date, or null.
 * @param current The newest so far, or null.
 * @returns True when the candidate is dated and the current is not, or is earlier.
 */
export function isLater(candidate: string | null, current: string | null): boolean {
  if (candidate === null) return false
  return current === null || Date.parse(candidate) > Date.parse(current)
}
