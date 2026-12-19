/** When a completed flight happened, and which of several is the newest: shared by Home's builders in the main process and Home's pane. */

import type { LogbookFlight } from './ipc'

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

/**
 * Whether one flight landed after another: by date, an undated flight ranking below a dated one, and by id when the dates are the same.
 *
 * @param a One flight.
 * @param b The other.
 * @returns True when `a` is the newer.
 */
function isNewer(a: LogbookFlight, b: LogbookFlight): boolean {
  const dateA = flightDate(a)
  const dateB = flightDate(b)
  if (dateA === dateB) return a.id > b.id
  return isLater(dateA, dateB)
}

/**
 * The newest of the completed flights: the one that landed last.
 *
 * @param flights The completed flights.
 * @returns The newest, or null when there are none.
 */
export function newestFlight<T extends LogbookFlight>(flights: readonly T[]): T | null {
  let newest: T | null = null
  for (const flight of flights) {
    if (newest === null || isNewer(flight, newest)) newest = flight
  }
  return newest
}
