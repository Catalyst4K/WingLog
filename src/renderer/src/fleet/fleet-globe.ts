/** Fleet's occupied-airport dots, shared hubs and the selected aircraft's label. */

import type { RouteMapAirport } from '@shared/ipc'
import type { GlobeAirport } from '../globe/RouteGlobe'
import { openingCentre, weightedMiddle, type LonLat } from '../globe/globe-geometry'

/** An active aircraft as the globe needs it: its registration and the airport it is at (null when not known). */
export interface FleetGlobeAircraft {
  registration: string
  icao: string | null
}

/** The globe's inputs. */
export interface FleetGlobeInputs {
  airports: GlobeAirport[]
  openingCentre: LonLat
}

/**
 * Works out the globe's airports and opening view.
 *
 * @param aircraft The active aircraft, in the list's order.
 * @param positions Where the airports are; an airport with no position has no dot.
 * @param ringedIcao The airport of the aircraft the list rests on, ringed; null for none.
 * @param registration The focused registration, when known.
 * @returns One dot per occupied airport, with a ring at shared hubs and a label at the focused airport.
 */
export function fleetGlobeInputs(
  aircraft: readonly FleetGlobeAircraft[],
  positions: readonly RouteMapAirport[],
  ringedIcao: string | null,
  registration?: string
): FleetGlobeInputs {
  const at = new Map<string, string[]>()
  for (const a of aircraft) {
    if (!a.icao) continue
    at.set(a.icao, [...(at.get(a.icao) ?? []), a.registration])
  }
  const airports: GlobeAirport[] = []
  const weighted: { position: LonLat; weight: number }[] = []
  for (const airport of positions) {
    const registrations = at.get(airport.icao)
    if (!registrations) continue
    const position: LonLat = [airport.lon, airport.lat]
    const focused = airport.icao === ringedIcao
    const others = registrations.length - 1
    const detail = registration && others > 0 ? `${registration} +${others}` : registration
    airports.push({
      position,
      label: focused ? [airport.icao, detail].filter(Boolean).join('\n') : null,
      isCurrent: focused,
      shared: others > 0
    })
    weighted.push({ position, weight: registrations.length })
  }
  return { airports, openingCentre: openingCentre(weightedMiddle(weighted), null) }
}

/**
 * The airports to ask the positions of: each one an active aircraft is at, once.
 *
 * @param aircraft The active aircraft.
 * @returns Their airports' ICAO codes, sorted, so the same fleet always asks the same thing.
 */
export function fleetAirportCodes(aircraft: readonly FleetGlobeAircraft[]): string[] {
  // ZZZZ is where a flight ended with no listed airport in range: no place on the globe, and not an airport to count.
  return [...new Set(aircraft.flatMap((a) => (a.icao && a.icao !== 'ZZZZ' ? [a.icao] : [])))].sort()
}
