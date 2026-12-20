/**
 * What the Logbook gives its globe (docs glass-lists.md, step 3; boards 12 and 22): every route flown, the flight the list rests on drawn
 * bold with both its airports labelled, or on the Landings tab the airport of the landing rested on ringed.
 */

import type { RouteMap } from '@shared/ipc'
import type { GlobeAirport, GlobeRoute } from '../globe/RouteGlobe'
import { greatCircleMidpoint, type LonLat } from '../globe/globe-geometry'
import { homeGlobeInputs } from '../home/home-globe'

/** What the list rests on: a flight (its route) or a landing (its airport); null for nothing yet. */
export type LogbookFocus =
  { kind: 'route'; dep: string; arr: string } | { kind: 'airport'; icao: string } | null

/** The globe's inputs. */
export interface LogbookGlobeInputs {
  routes: GlobeRoute[]
  airports: GlobeAirport[]
  highlight: { a: LonLat; b: LonLat } | null
  openingCentre: LonLat
}

/**
 * Where each airport of the route map is.
 *
 * @param map The route map.
 * @returns Each airport's position by its ICAO code.
 */
export function routeMapPositions(map: RouteMap): Map<string, LonLat> {
  const at = new Map<string, LonLat>()
  for (const route of map.routes) {
    at.set(route.a.icao, [route.a.lon, route.a.lat])
    at.set(route.b.icao, [route.b.lon, route.b.lat])
  }
  return at
}

/**
 * Where the globe turns to for a flight: its route's middle along the great circle.
 *
 * @param positions Where the airports are.
 * @param dep The departure airport.
 * @param arr The arrival airport.
 * @returns The middle, or null when either airport has no position (the globe then has nowhere to turn).
 */
export function routeCentre(positions: Map<string, LonLat>, dep: string, arr: string): LonLat | null {
  const a = positions.get(dep)
  const b = positions.get(arr)
  return a && b ? greatCircleMidpoint(a, b) : null
}

/**
 * Works out the globe's routes, airports, highlight and opening view.
 *
 * @param map The route map: every airport pair flown, both directions as one.
 * @param focus What the list rests on.
 * @returns The inputs: Home's routes and airports (the five most visited labelled), with the focus's airports labelled too, and a
 *   landing's airport ringed.
 */
export function logbookGlobeInputs(map: RouteMap, focus: LogbookFocus): LogbookGlobeInputs {
  const positions = routeMapPositions(map)
  if (focus?.kind === 'airport') {
    const position = positions.get(focus.icao)
    // The landing's airport is ringed and labelled as Home rings the current airport.
    const current = position ? { icao: focus.icao, position: { lon: position[0], lat: position[1] } } : null
    // The opening view stays the unfocused one: Home leans it toward its current airport, which here would snap the globe before it turns.
    const { openingCentre } = homeGlobeInputs(map, null)
    return { ...homeGlobeInputs(map, current), openingCentre, highlight: null }
  }
  if (focus?.kind === 'route') {
    const a = positions.get(focus.dep)
    const b = positions.get(focus.arr)
    return { ...homeGlobeInputs(map, null, [focus.dep, focus.arr]), highlight: a && b ? { a, b } : null }
  }
  return { ...homeGlobeInputs(map, null), highlight: null }
}
