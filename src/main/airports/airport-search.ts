/**
 * Local reference list for Dispatch's departure/destination airport search. Vendored
 * data, not a live API: resources/airports.csv — a trimmed slice of OurAirports'
 * airports.csv (public domain, see resources/airports.LICENSE.txt and
 * docs/decisions.md), kept to rows with a 4-letter icao_code or gps_code and projected
 * down to icao,name,municipality,iso_country,type,latitude_deg,longitude_deg. Unlike the
 * two other vendored CSVs in this app, the real OurAirports source has quoted fields —
 * parseCsvRows (db/csv.ts) is quote-aware for exactly this reason.
 *
 * Bundled via Vite's `?raw` import, same pattern as icao-types.ts.
 */

import type { AirportOption, RouteMapAirport } from '@shared/ipc'
import { columnIndex, parseCsvRows } from '../db/csv'
import airportsRaw from '../../../resources/airports.csv?raw'
import { greatCircleNm } from '@shared/geo'
import { lazy } from '@shared/lazy'

/**
 * @param raw The OurAirports CSV.
 * @returns Every airport with an ICAO code, for search.
 */
export function loadAirports(raw: string): AirportOption[] {
  const [header, ...rows] = parseCsvRows(raw)
  const icaoIdx = columnIndex(header, 'icao')
  const nameIdx = columnIndex(header, 'name')
  const municipalityIdx = columnIndex(header, 'municipality')
  const isoCountryIdx = columnIndex(header, 'iso_country')

  return rows
    .filter((row) => row[icaoIdx] && row[nameIdx])
    .map((row) => ({
      icao: row[icaoIdx],
      name: row[nameIdx],
      municipality: row[municipalityIdx] || null,
      isoCountry: row[isoCountryIdx] ?? ''
    }))
}

const MAX_RESULTS = 20

/**
 * Case-insensitive substring match over ICAO code, name, and municipality.
 *
 * @param airports The airport list.
 * @param query What the user typed.
 * @returns Up to 20 matches; none for a query under two characters.
 */
export function searchAirportList(airports: AirportOption[], query: string): AirportOption[] {
  const q = query.trim().toLowerCase()
  if (q.length < 2) return []

  const results: AirportOption[] = []
  for (const a of airports) {
    if (
      a.icao.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      (a.municipality?.toLowerCase().includes(q) ?? false)
    ) {
      results.push(a)
      if (results.length >= MAX_RESULTS) break
    }
  }
  return results
}

// Parsed on first search, not at module load — ~43,400 rows is a real chunk of main-
// process heap (docs/decisions.md, memory-usage entry) that a session never touching
// Dispatch's airport search has no reason to pay for.
const allAirports = lazy(() => loadAirports(airportsRaw))

/**
 * Searches the vendored airports for Dispatch.
 *
 * @param query What the user typed.
 * @returns Up to 20 matches from the vendored list.
 */
export function searchAirports(query: string): AirportOption[] {
  return searchAirportList(allAirports(), query)
}

// The country of each airport, for the logbook's countries visited; built on first use, from the list search already parses.
const airportCountries = lazy(
  () => new Map(allAirports().map((airport) => [airport.icao, airport.isoCountry]))
)

/**
 * @param icao The airport.
 * @returns Its ISO country code, or null when it is not in the vendored list or has none.
 */
export function getAirportCountry(icao: string): string | null {
  return airportCountries().get(icao) || null
}

/**
 * @param raw The OurAirports CSV.
 * @returns Each ICAO code's position.
 */
export function loadAirportCoords(raw: string): Map<string, { lat: number; lon: number }> {
  const [header, ...rows] = parseCsvRows(raw)
  const icaoIdx = columnIndex(header, 'icao')
  const latIdx = columnIndex(header, 'latitude_deg')
  const lonIdx = columnIndex(header, 'longitude_deg')

  const coords = new Map<string, { lat: number; lon: number }>()
  for (const row of rows) {
    const icao = row[icaoIdx]
    const latRaw = row[latIdx]
    const lonRaw = row[lonIdx]
    // Number('') is 0, not NaN — a blank field must be rejected before the conversion, or
    // a row with no coordinates on file silently becomes null island (0, 0).
    if (!icao || !latRaw || !lonRaw) continue
    const lat = Number(latRaw)
    const lon = Number(lonRaw)
    if (Number.isFinite(lat) && Number.isFinite(lon)) coords.set(icao, { lat, lon })
  }
  return coords
}

// Separate lazy cache from allAirports above — a session that only needs distance (or
// only search) shouldn't pay to parse the columns the other one uses.
const airportCoords = lazy(() => loadAirportCoords(airportsRaw))

/**
 * @param icao The airport.
 * @returns Its position, or null if it isn't in the vendored list.
 */
export function getAirportCoords(icao: string): { lat: number; lon: number } | null {
  return airportCoords().get(icao) ?? null
}

/** The most airports one `airport:positions` call reads: more than any fleet or logbook has, so a bad payload can't make it slow. */
export const AIRPORT_POSITIONS_MAX = 500

/**
 * Where each of a list of airports is, for the lists' globe (docs glass-lists.md). The list comes from the renderer, so it is checked
 * here: anything but an array of strings reads as empty, other entries are skipped, and repeats are read once.
 *
 * @param icaos The airports' ICAO codes, as the renderer sent them.
 * @returns Each known airport's code and position, in the order asked; an airport not in the vendored list is left out.
 */
export function airportPositions(icaos: unknown): RouteMapAirport[] {
  if (!Array.isArray(icaos)) return []
  const seen = new Set<string>()
  const found: RouteMapAirport[] = []
  for (const entry of icaos.slice(0, AIRPORT_POSITIONS_MAX)) {
    if (typeof entry !== 'string' || seen.has(entry)) continue
    seen.add(entry)
    const coords = getAirportCoords(entry)
    if (coords) found.push({ icao: entry, lat: coords.lat, lon: coords.lon })
  }
  return found
}

/**
 * Great-circle (as-the-crow-flies) distance between two airports, in nautical miles —
 * used for Logbook's total-distance stat, not a routed distance. Null if either ICAO
 * isn't in the vendored list (an unlisted airstrip, or a typo'd/placeholder code from a
 * CSV import) — the caller treats that flight as contributing 0 rather than guessing.
 *
 * @param depIcao The departure airport.
 * @param arrIcao The arrival airport.
 * @returns The distance in nautical miles, or null.
 */
export function greatCircleDistanceNm(depIcao: string, arrIcao: string): number | null {
  const dep = getAirportCoords(depIcao)
  const arr = getAirportCoords(arrIcao)
  if (!dep || !arr) return null
  return greatCircleNm(dep, arr)
}

/**
 * Intermediate points along the great-circle path from `depIcao` to `arrIcao`, as
 * [lon, lat] pairs (GeoJSON order, matching route.ts's parseRouteFromOfpJson) — a fallback
 * planned-route line for Logbook flights with no OFP on file (docs/plans/
 * great-circle-fallback-route.md). Null under the same conditions as
 * greatCircleDistanceNm: either ICAO isn't in the vendored list.
 *
 * Spherical interpolation (slerp along the geodesic in 3D Cartesian space), not a naive
 * lerp between the two lat/lon pairs — MapLibre draws a line as straight segments in Web
 * Mercator between whatever points it's given, so a 2-point line wouldn't curve the way a
 * real great circle does on a long-haul route, and a plain lat/lon lerp also breaks across
 * the antimeridian. Working in Cartesian space sidesteps both.
 *
 * @param depIcao The departure airport.
 * @param arrIcao The arrival airport.
 * @param points How many points to return, both ends included.
 * @returns The points along the great circle, or null if either airport is unknown.
 */
export function greatCircleWaypoints(
  depIcao: string,
  arrIcao: string,
  points = 100
): [number, number][] | null {
  const dep = getAirportCoords(depIcao)
  const arr = getAirportCoords(arrIcao)
  if (!dep || !arr) return null

  const lat1 = (dep.lat * Math.PI) / 180
  const lon1 = (dep.lon * Math.PI) / 180
  const lat2 = (arr.lat * Math.PI) / 180
  const lon2 = (arr.lon * Math.PI) / 180

  const angularDist =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2
      )
    )

  // Same airport twice (or ~coincident) — a real if odd possibility from a CSV import.
  // The slerp weights below divide by sin(angularDist), which is ~0 here; a single-point
  // "line" is the sane degenerate case rather than propagating NaN.
  if (angularDist < 1e-10) return [[dep.lon, dep.lat]]

  const coords: [number, number][] = []
  for (let i = 0; i < points; i++) {
    const f = i / (points - 1)
    const a = Math.sin((1 - f) * angularDist) / Math.sin(angularDist)
    const b = Math.sin(f * angularDist) / Math.sin(angularDist)
    const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2)
    const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2)
    const z = a * Math.sin(lat1) + b * Math.sin(lat2)
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y))
    const lon = Math.atan2(y, x)
    coords.push([(lon * 180) / Math.PI, (lat * 180) / Math.PI])
  }
  return coords
}

interface AirportLocation {
  lat: number
  lon: number
  type: string
}

// Types this vendored slice actually contains, checked live: heliport,
// small_airport, seaplane_base, balloonport, medium_airport, large_airport — no 'closed'
// row survived the original CSV trim, so that exclusion
// below is defensive rather than exercised by the current data; kept because OurAirports'
// own schema uses it and a future re-vendor could reintroduce one.
const NON_PRIMARY_AIRPORT_TYPES = new Set(['heliport', 'closed'])

/**
 * @param raw The OurAirports CSV.
 * @returns Each ICAO code's position and airport type.
 */
export function loadAirportLocations(raw: string): Map<string, AirportLocation> {
  const [header, ...rows] = parseCsvRows(raw)
  const icaoIdx = columnIndex(header, 'icao')
  const typeIdx = columnIndex(header, 'type')
  const latIdx = columnIndex(header, 'latitude_deg')
  const lonIdx = columnIndex(header, 'longitude_deg')

  const locations = new Map<string, AirportLocation>()
  for (const row of rows) {
    const icao = row[icaoIdx]
    const latRaw = row[latIdx]
    const lonRaw = row[lonIdx]
    if (!icao || !latRaw || !lonRaw) continue
    const lat = Number(latRaw)
    const lon = Number(lonRaw)
    if (Number.isFinite(lat) && Number.isFinite(lon))
      locations.set(icao, { lat, lon, type: row[typeIdx] ?? '' })
  }
  return locations
}

const airportLocations = lazy(() => loadAirportLocations(airportsRaw))

/**
 * The nearest vendored airport to a position — the reverse of getAirportCoords, needed by
 * both multiple-landings.md (per-touchdown ICAO, replacing the assumption that a touchdown
 * happens at flight.arr_icao) and free-flight-tracking.md (departure/arrival for a flight
 * with no filed plan). Prefers a real airfield over a heliport/closed strip when both are
 * within range — a heliport is the literal nearest point in real vendored data checked
 * against Hong Kong's old Kai Tak site (: Wan Chai and Shun Tak heliports sit
 * closer than the nearest real airfield there) — but falls back to one if that's genuinely
 * all that's in range, rather than reporting nothing. Null when nothing at all is within
 * maxDistanceNm.
 *
 * @param lat Latitude in degrees.
 * @param lon Longitude in degrees.
 * @param maxDistanceNm How far to look.
 * @returns The nearest airport's ICAO code, or null.
 */
export function nearestAirport(lat: number, lon: number, maxDistanceNm: number): string | null {
  let bestIcao: string | null = null
  let bestDistance = Infinity
  let bestFallbackIcao: string | null = null
  let bestFallbackDistance = Infinity

  for (const [icao, location] of airportLocations()) {
    const distance = greatCircleNm({ lat, lon }, location)
    if (distance > maxDistanceNm) continue
    if (NON_PRIMARY_AIRPORT_TYPES.has(location.type)) {
      if (distance < bestFallbackDistance) {
        bestFallbackDistance = distance
        bestFallbackIcao = icao
      }
      continue
    }
    if (distance < bestDistance) {
      bestDistance = distance
      bestIcao = icao
    }
  }
  return bestIcao ?? bestFallbackIcao
}
