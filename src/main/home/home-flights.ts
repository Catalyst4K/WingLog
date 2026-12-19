/** What the Home builders share: the airport lookups they are given, the date of a flight, and an airport pair as one key. */

export { flightDate, isLater } from '@shared/flight-date'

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
