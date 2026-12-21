/**
 * What Home gives the route globe (docs home-page.md, step 2): the routes, the airports with a few labelled, the current airport ringed,
 * and the opening view, worked out from the route map and the current airport.
 */

import type { RouteMap } from '@shared/ipc'
import type { GlobeAirport, GlobeLayout, GlobeRoute } from '../globe/RouteGlobe'
import { openingCentre, weightedMiddle, type LonLat } from '../globe/globe-geometry'

/** How many of the most visited airports are labelled. */
const LABELLED_AIRPORTS = 5

/** The current airport, as `logbook:suggestions` gives it. */
export interface CurrentAirport {
  icao: string
  position: { lat: number; lon: number } | null
}

/** The globe's inputs. */
export interface HomeGlobeInputs {
  routes: GlobeRoute[]
  airports: GlobeAirport[]
  openingCentre: LonLat
}

/**
 * Works out the globe's routes, airports and opening view.
 *
 * @param map The route map: every airport pair flown, both directions as one.
 * @param current The current airport, or null when there is none.
 * @param alsoLabelled More airports to label beside the most visited (the Logbook's rested-on flight's, docs glass-lists.md).
 * @returns The globe's inputs. An empty logbook has no routes, only the current airport, and opens on it (or on 0°E 30°N).
 */
export function homeGlobeInputs(
  map: RouteMap,
  current: CurrentAirport | null,
  alsoLabelled: readonly string[] = []
): HomeGlobeInputs {
  const visits = new Map<string, { position: LonLat; flights: number }>()
  for (const route of map.routes) {
    for (const end of [route.a, route.b]) {
      const entry = visits.get(end.icao) ?? { position: [end.lon, end.lat], flights: 0 }
      entry.flights += route.flights
      visits.set(end.icao, entry)
    }
  }
  const currentPosition: LonLat | null = current?.position
    ? [current.position.lon, current.position.lat]
    : null
  if (current && currentPosition && !visits.has(current.icao))
    visits.set(current.icao, { position: currentPosition, flights: 0 })

  const labelled = new Set(
    [...visits.entries()]
      .sort(([icaoA, a], [icaoB, b]) => b.flights - a.flights || icaoA.localeCompare(icaoB))
      .slice(0, LABELLED_AIRPORTS)
      .map(([icao]) => icao)
  )
  if (current) labelled.add(current.icao)
  for (const icao of alsoLabelled) labelled.add(icao)

  const airports: GlobeAirport[] = [...visits.entries()].map(([icao, entry]) => ({
    position: entry.position,
    label: labelled.has(icao) ? icao : null,
    isCurrent: icao === current?.icao
  }))
  const middle = weightedMiddle(
    [...visits.values()].map((entry) => ({ position: entry.position, weight: entry.flights }))
  )
  return {
    routes: map.routes.map((route) => ({
      a: [route.a.lon, route.a.lat],
      b: [route.b.lon, route.b.lat],
      flights: route.flights
    })),
    airports,
    openingCentre: openingCentre(middle, currentPosition)
  }
}

/** The pane's width in a wide window, and its gap from the page's edges, in CSS pixels (board 02: 380 px, 16 px in). */
export const PANE_WIDTH_PX = 380
export const PANE_INSET_PX = 16

/** How far the globe's edge reaches under the pane at the opening view, in CSS pixels: the glass covers only the glow and rim. */
const UNDER_PANE_PX = 6

/** The globe's radius as a share of the page's height (board 02: 400 of 824), and its centre's height. */
const WIDE_RADIUS_SHARE = 0.485
const WIDE_CENTRE_SHARE = 0.54
/** The smallest gap left of the globe in a wide window, in CSS pixels. */
const WIDE_LEFT_GAP_PX = 16

/**
 * Where the globe sits in a wide window: as large as the height allows, its right edge just under the pane's left edge.
 *
 * @param width The page's width, in CSS pixels.
 * @param height The page's height, in CSS pixels.
 * @returns The globe's centre and radius.
 */
export function wideLayout(width: number, height: number): GlobeLayout {
  const paneLeft = width - PANE_INSET_PX - PANE_WIDTH_PX
  const r = Math.max(
    0,
    Math.min(height * WIDE_RADIUS_SHARE, (paneLeft + UNDER_PANE_PX - WIDE_LEFT_GAP_PX) / 2)
  )
  return { cx: paneLeft + UNDER_PANE_PX - r, cy: height * WIDE_CENTRE_SHARE, r }
}

/** In a narrow window, the globe's radius at most (board 02 at 760 px: 270) and its gap above, in CSS pixels. */
export const NARROW_MAX_RADIUS_PX = 270
const NARROW_TOP_GAP_PX = 24
const NARROW_SIDE_GAP_PX = 20

/**
 * Where the globe sits in a narrow window: centred at the top of its box.
 *
 * @param width The box's width, in CSS pixels.
 * @returns The globe's centre and radius.
 */
export function narrowLayout(width: number): GlobeLayout {
  const r = Math.max(0, Math.min(NARROW_MAX_RADIUS_PX, width / 2 - NARROW_SIDE_GAP_PX))
  return { cx: width / 2, cy: NARROW_TOP_GAP_PX + r, r }
}
