/**
 * The nearest vendored runway end to a position, for the approach phase (winglog-backend's docs/plans/approach-phase.md): the grid in
 * runway-grid.ts built once, on first use, from the vendored runways.
 */
import { lazy } from '@shared/lazy'
import { buildRunwayGrid, nearestRunwayEnd, type NearestRunway } from './runway-grid'
import { getAllRunwayEnds } from './runway-lookup'

const vendoredGrid = lazy(() => buildRunwayGrid(getAllRunwayEnds()))

/**
 * @param lat Latitude, degrees.
 * @param lon Longitude, degrees.
 * @returns The nearest vendored runway end within 60 nm, or null.
 */
export function nearestVendoredRunway(lat: number, lon: number): NearestRunway | null {
  return nearestRunwayEnd(vendoredGrid(), lat, lon)
}
