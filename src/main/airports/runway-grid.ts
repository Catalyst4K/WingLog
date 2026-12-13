/**
 * The nearest runway end to a position, quickly enough to ask once a second while a flight is tracked (the approach phase's "near an airport"
 * signal; winglog-backend's docs/plans/approach-phase.md, plan check point 11). The vendored runway ends are put in a grid of half-degree
 * cells once, so a lookup visits a few cells and not all 43,000 airports. The rule is the replay study's (docs/approach-study/lib.mjs).
 */
import { METRES_PER_DEGREE_LAT, METRES_PER_NM, greatCircleM } from '@shared/geo'

/** What the grid needs of a runway end. */
export interface GridEnd {
  icao: string
  lat: number
  lon: number
}

/** The grid cell size, degrees. */
const CELL_DEG = 0.5
/** How far to look, nautical miles: beyond this there is "no airport near", which the approach rules read as an unknown distance. */
export const NEAREST_RUNWAY_MAX_NM = 60

/** The nearest runway end found. */
export interface NearestRunway {
  icao: string
  distanceM: number
}

/** Runway ends in a grid. */
export interface RunwayGrid {
  cells: ReadonlyMap<string, readonly GridEnd[]>
}

/** How many cells go round the world in longitude: the column after the last is the first again (the 180th meridian). */
const COLUMNS = 360 / CELL_DEG

/**
 * @param column A longitude cell, possibly past either end.
 * @returns The same cell, wrapped into 0 to 719.
 */
function wrapColumn(column: number): number {
  return ((column % COLUMNS) + COLUMNS) % COLUMNS
}

/**
 * @param lat Latitude, degrees.
 * @param lon Longitude, degrees.
 * @returns The grid cell's key.
 */
function cellKey(lat: number, lon: number): string {
  return `${Math.floor(lat / CELL_DEG)},${wrapColumn(Math.floor(lon / CELL_DEG))}`
}

/**
 * @param ends Runway ends, each with a position.
 * @returns The ends in a grid.
 */
export function buildRunwayGrid(ends: readonly GridEnd[]): RunwayGrid {
  const cells = new Map<string, GridEnd[]>()
  for (const end of ends) {
    if (!Number.isFinite(end.lat) || !Number.isFinite(end.lon)) continue
    const key = cellKey(end.lat, end.lon)
    const cell = cells.get(key)
    if (cell) cell.push(end)
    else cells.set(key, [end])
  }
  return { cells }
}

/**
 * @param grid The runway ends.
 * @param lat Latitude, degrees.
 * @param lon Longitude, degrees.
 * @param maxNm How far to look, nautical miles.
 * @returns The nearest runway end's airport and distance, or null when none is within `maxNm`.
 */
export function nearestRunwayEnd(
  grid: RunwayGrid,
  lat: number,
  lon: number,
  maxNm: number = NEAREST_RUNWAY_MAX_NM
): NearestRunway | null {
  const maxM = maxNm * METRES_PER_NM
  // Cells to look across: a degree of longitude is shorter away from the equator, so more cells are needed there.
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180))
  const span = Math.ceil(maxM / METRES_PER_DEGREE_LAT / CELL_DEG / cosLat) + 1
  const latCell = Math.floor(lat / CELL_DEG)
  const lonCell = Math.floor(lon / CELL_DEG)
  let best: NearestRunway | null = null
  for (let a = latCell - span; a <= latCell + span; a++) {
    for (let b = lonCell - span; b <= lonCell + span; b++) {
      for (const end of grid.cells.get(`${a},${wrapColumn(b)}`) ?? []) {
        const distanceM = greatCircleM({ lat, lon }, { lat: end.lat, lon: end.lon })
        if (!best || distanceM < best.distanceM) best = { icao: end.icao, distanceM }
      }
    }
  }
  return best && best.distanceM <= maxM ? best : null
}
