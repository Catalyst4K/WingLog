/** The route map for Home's globe: one line for each airport pair among the completed flights (docs home-page.md, step 1). */

import type { LogbookFlight, RouteMap, RouteMapEntry } from '@shared/ipc'
import { flightDate, isLater, pairOf, type AirportLookups } from './home-flights'

/**
 * Groups the completed flights into airport pairs, A to B and B to A as one. A flight that lands where it left has no line and is left
 * out; a pair with an airport missing from the list is left out and counted. Neither is an error, and both still count in the totals.
 *
 * @param flights The completed, not-deleted flights.
 * @param airports Where airports are.
 * @returns The lines, most flown first, and how many pairs could not be placed.
 */
export function buildRouteMap(
  flights: readonly LogbookFlight[],
  airports: Pick<AirportLookups, 'coords'>
): RouteMap {
  const pairs = new Map<string, { first: string; second: string; flights: number; last: string | null }>()
  for (const flight of flights) {
    if (flight.depIcao === flight.arrIcao) continue
    const { first, second, key } = pairOf(flight.depIcao, flight.arrIcao)
    const pair = pairs.get(key) ?? { first, second, flights: 0, last: null }
    pair.flights += 1
    const date = flightDate(flight)
    if (isLater(date, pair.last)) pair.last = date
    pairs.set(key, pair)
  }

  const routes: RouteMapEntry[] = []
  let skippedRoutes = 0
  for (const pair of pairs.values()) {
    const a = airports.coords(pair.first)
    const b = airports.coords(pair.second)
    if (!a || !b) {
      skippedRoutes += 1
      continue
    }
    routes.push({
      a: { icao: pair.first, lat: a.lat, lon: a.lon },
      b: { icao: pair.second, lat: b.lat, lon: b.lon },
      flights: pair.flights,
      lastFlownUtc: pair.last
    })
  }
  routes.sort(
    (x, y) => y.flights - x.flights || x.a.icao.localeCompare(y.a.icao) || x.b.icao.localeCompare(y.b.icao)
  )
  return { routes, skippedRoutes }
}
