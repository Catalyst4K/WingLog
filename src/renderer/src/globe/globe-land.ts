/**
 * The land the route globe draws, from Natural Earth (public domain), bundled so the globe needs no network: the 1:110m outlines, and the
 * finer 1:50m ones for a globe zoomed in, loaded the first time one is. Both files were made once from world-atlas 2.0.2's `land-110m.json`
 * and `land-50m.json` (Natural Earth 4.1.0, as TopoJSON): turned into GeoJSON, their polygons gathered into one MultiPolygon and the
 * coordinates rounded to 0.01°. The package is not a dependency of the app.
 * The finer outlines also lost every detail under 0.03°, less than a pixel at the closest zoom: with all of it, a drag drew at half speed.
 */

import type { MultiPolygon } from 'geojson'
import { lazy } from '@shared/lazy'
import land from './land-110m.json'

/** Every landmass as one MultiPolygon, [longitude, latitude] in degrees. */
export const LAND = land as MultiPolygon

/** The globe's radius, in CSS pixels, from which the 1:110m outlines look blocky and the finer ones are drawn. */
const FINE_LAND_FROM_RADIUS_PX = 700

/** The 1:50m outlines, loaded on first use. */
export const loadFineLand = lazy((): Promise<MultiPolygon> =>
  import('./land-50m.json').then((file) => file.default as MultiPolygon)
)

/**
 * @param radiusPx The globe's radius on screen, in CSS pixels.
 * @returns Whether a globe this large needs the finer outlines.
 */
export function needsFineLand(radiusPx: number): boolean {
  return radiusPx >= FINE_LAND_FROM_RADIUS_PX
}
