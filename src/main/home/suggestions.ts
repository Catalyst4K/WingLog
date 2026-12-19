/** Where to fly next: the places usually flown to from where the pilot is now (docs home-page.md, step 1). */

import type { FlightSuggestion, FlightSuggestions, LogbookFlight } from '@shared/ipc'
import { flightDate, isLater } from './home-flights'

const MOST_SUGGESTIONS = 3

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
 * The pilot's current location is the arrival airport of the newest completed flight; the suggestions are the airports flown to from
 * there before, most flown first, ties by the most recent.
 *
 * @param flights The completed, not-deleted flights.
 * @returns The current airport, and at most three suggestions.
 */
export function buildSuggestions(flights: readonly LogbookFlight[]): FlightSuggestions {
  let newest: LogbookFlight | null = null
  for (const flight of flights) {
    if (newest === null || isNewer(flight, newest)) newest = flight
  }
  if (newest === null) return { from: null, suggestions: [] }
  const from = newest.arrIcao

  const byDestination = new Map<
    string,
    { flights: number; blockSum: number; blockCount: number; last: string | null }
  >()
  for (const flight of flights) {
    if (flight.depIcao !== from || flight.arrIcao === from) continue
    const entry = byDestination.get(flight.arrIcao) ?? { flights: 0, blockSum: 0, blockCount: 0, last: null }
    entry.flights += 1
    if (flight.blockMinutes !== null && flight.blockMinutes > 0) {
      entry.blockSum += flight.blockMinutes
      entry.blockCount += 1
    }
    const date = flightDate(flight)
    if (isLater(date, entry.last)) entry.last = date
    byDestination.set(flight.arrIcao, entry)
  }

  const suggestions: FlightSuggestion[] = [...byDestination.entries()].map(([icao, entry]) => ({
    icao,
    flights: entry.flights,
    averageBlockMinutes: entry.blockCount > 0 ? Math.round(entry.blockSum / entry.blockCount) : null,
    lastFlownUtc: entry.last
  }))
  suggestions.sort(
    (x, y) =>
      y.flights - x.flights ||
      (isLater(x.lastFlownUtc, y.lastFlownUtc) ? -1 : 0) ||
      (isLater(y.lastFlownUtc, x.lastFlownUtc) ? 1 : 0) ||
      x.icao.localeCompare(y.icao)
  )
  return { from, suggestions: suggestions.slice(0, MOST_SUGGESTIONS) }
}
