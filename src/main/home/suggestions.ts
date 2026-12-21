/** Where to fly next: the places usually flown to from where the pilot is now (docs home-page.md, step 1). */

import type { FlightSuggestion, FlightSuggestions, LogbookFlight } from '@shared/ipc'
import { newestFlight } from '@shared/flight-date'
import { flightDate, isLater, type LatLon } from './home-flights'

const MOST_SUGGESTIONS = 3

/**
 * The fleet's current airport, for a logbook with no flight yet: that of the first aircraft in service (lowest id) that has one.
 *
 * @param aircraft The fleet, retired aircraft included.
 * @returns An ICAO code, or null when no aircraft in service has a current airport.
 */
export function fleetCurrentAirport(
  aircraft: readonly { id: number; currentIcao: string | null; retiredAt: string | null }[]
): string | null {
  const placed = aircraft
    .filter((a) => a.retiredAt === null && a.currentIcao !== null && a.currentIcao.trim() !== '')
    .sort((a, b) => a.id - b.id)
  return placed[0]?.currentIcao?.trim().toUpperCase() ?? null
}

/** What the suggestions need besides the flights: where an airport is, and the fleet's own idea of where it is. */
export interface SuggestionPlace {
  /** An airport's position, or null when it is not in the bundled list. */
  coords: (icao: string) => LatLon | null
  /** The current airport of an aircraft in the fleet, for a logbook with no flight yet; null when none has one. */
  fleetAirport: string | null
}

/**
 * The pilot's current location is the arrival airport of the newest completed flight (with no flight yet, the fleet's current airport);
 * the suggestions are the airports flown to from there before, most flown first, ties by the most recent.
 *
 * @param flights The completed, not-deleted flights.
 * @param place Where airports are, and the fleet's current airport.
 * @returns The current airport and its position, and at most three suggestions.
 */
export function buildSuggestions(
  flights: readonly LogbookFlight[],
  place: SuggestionPlace
): FlightSuggestions {
  const from = newestFlight(flights)?.arrIcao ?? place.fleetAirport
  if (from === null) return { from: null, fromPosition: null, suggestions: [] }
  const fromPosition = place.coords(from)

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
  return { from, fromPosition, suggestions: suggestions.slice(0, MOST_SUGGESTIONS) }
}
