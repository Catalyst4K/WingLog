/**
 * The land the route globe draws: Natural Earth's 1:110m land (public domain), bundled so the globe needs no network. `land-110m.json` was
 * made once from world-atlas 2.0.2's `land-110m.json` (Natural Earth 4.1.0, as TopoJSON) with topojson-client's `feature`, its polygons
 * gathered into one MultiPolygon and the coordinates rounded to 0.01°; neither package is a dependency of the app.
 */

import type { MultiPolygon } from 'geojson'
import land from './land-110m.json'

/** Every landmass as one MultiPolygon, [longitude, latitude] in degrees. */
export const LAND = land as MultiPolygon
