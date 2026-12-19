/**
 * What Home reads (docs home-page.md, step 2): the route map, the stats and the suggestions worked out in the main process (step 1), the
 * flight planned or under way, and the last flight with its aircraft, landing and score. Read when Home opens and again when another
 * WingLog changes the data behind it.
 */

import { useEffect, useRef, useState } from 'react'
import type {
  Aircraft,
  FlightSuggestions,
  HomeStats,
  LandingWithDetails,
  LogbookFlight,
  RouteMap
} from '@shared/ipc'
import { newestFlight } from '@shared/flight-date'
import { winglogApi } from '../data/winglog-api'
import { useDataChanged } from '../app/use-data-changed'
import { reportError, runAsync } from '../report-error'
import type { LonLat } from '../globe/globe-geometry'

/** The flight planned or under way, with its aircraft and its arc's two ends. */
export interface FlightNow {
  flight: LogbookFlight
  aircraft: Aircraft | null
  /** Its two airports' positions, or null when either is not in the bundled list. */
  ends: { a: LonLat; b: LonLat } | null
}

/** The last completed flight, with its aircraft, its last touchdown and its score. */
export interface LastFlight {
  flight: LogbookFlight
  aircraft: Aircraft | null
  /** The last touchdown, or null when none was recorded. */
  landing: LandingWithDetails | null
  score: number | null
}

/** Everything Home shows. */
export interface HomeData {
  routeMap: RouteMap
  stats: HomeStats
  suggestions: FlightSuggestions
  flightNow: FlightNow | null
  lastFlight: LastFlight | null
  /** A place name for the current airport and each suggestion (the town it serves, else its name), by ICAO code. */
  places: Record<string, string>
}

/**
 * Reads everything Home shows.
 *
 * @returns The data, or null until it has been read once.
 */
export function useHomeData(): HomeData | null {
  const [data, setData] = useState<HomeData | null>(null)
  const generation = useRef(0)
  const reload = (): void => {
    const mine = ++generation.current
    runAsync(
      'HomeView reload',
      readHomeData().then((next) => {
        // A later read has started meanwhile: its answer is the one to show.
        if (mine === generation.current) setData(next)
      })
    )
  }
  useEffect(reload, [])
  useDataChanged(reload)
  return data
}

/**
 * Reads Home's data from the main process.
 *
 * @returns The data.
 */
async function readHomeData(): Promise<HomeData> {
  const api = winglogApi()
  const [routeMap, stats, suggestions, allFlights, flights, aircraft, scores] = await Promise.all([
    api.logbookGetRouteMap(),
    api.logbookGetHomeStats(),
    api.logbookGetSuggestions(),
    // Every flight, as Track reads them: the flight now is the planned or active one, with or without an OFP (one planned without
    // SimBrief, or a free flight, has none, so Dispatch's dispatchGetInProgressFlight would leave it out).
    api.flightList(),
    api.logbookListCompletedFlights(),
    api.aircraftList(),
    api.logbookListFlightScores()
  ])
  const aircraftFor = (id: number | null): Aircraft | null => aircraft.find((a) => a.id === id) ?? null
  const last = newestFlight(flights)
  const now = allFlights.find((f) => f.status === 'planned' || f.status === 'active') ?? null
  const [landings, nowRoute, places] = await Promise.all([
    last ? api.logbookListLandings(last.id) : Promise.resolve([]),
    now ? api.logbookGreatCircleRoute(now.depIcao, now.arrIcao) : Promise.resolve(null),
    placeNames([suggestions.from, ...suggestions.suggestions.map((s) => s.icao)])
  ])
  return {
    routeMap,
    stats,
    suggestions,
    flightNow: now
      ? {
          flight: now,
          aircraft: aircraftFor(now.aircraftId),
          ends: arcEnds(nowRoute)
        }
      : null,
    lastFlight: last
      ? {
          flight: last,
          aircraft: aircraftFor(last.aircraftId),
          landing: lastTouchdown(landings),
          score: scores.find((s) => s.flightId === last.id)?.score ?? null
        }
      : null,
    places
  }
}

/**
 * The two ends of a great circle the main process worked out.
 *
 * @param points Its points as [longitude, latitude], or null when an airport is not in the bundled list.
 * @returns The first and last, or null.
 */
function arcEnds(points: [number, number][] | null): { a: LonLat; b: LonLat } | null {
  if (!points || points.length < 2) return null
  return { a: points[0], b: points[points.length - 1] }
}

/**
 * The last of a flight's touchdowns.
 *
 * @param landings Its touchdowns.
 * @returns The one with the highest sequence number, or null when there are none.
 */
function lastTouchdown(landings: readonly LandingWithDetails[]): LandingWithDetails | null {
  return landings.reduce<LandingWithDetails | null>(
    (last, landing) => (!last || landing.seq > last.seq ? landing : last),
    null
  )
}

/**
 * Looks up a place name for each airport: the town it serves, else its own name. A failed or empty lookup leaves the airport out, so the
 * page shows its code alone.
 *
 * @param codes ICAO codes, nulls skipped.
 * @returns The names by code.
 */
async function placeNames(codes: readonly (string | null)[]): Promise<Record<string, string>> {
  const unique = [...new Set(codes.filter((code): code is string => code !== null))]
  const found = await Promise.all(
    unique.map(async (code) => {
      try {
        const hit = (await winglogApi().airportSearch(code)).find((option) => option.icao === code)
        return [code, hit ? (hit.municipality ?? hit.name) : null] as const
      } catch (error) {
        // A name is a courtesy: the code alone still says where.
        reportError('HomeView airportSearch', error)
        return [code, null] as const
      }
    })
  )
  return Object.fromEntries(found.filter((entry): entry is readonly [string, string] => entry[1] !== null))
}
