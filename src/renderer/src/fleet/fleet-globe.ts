/**
 * What Fleet gives its globe (docs glass-lists.md, step 2; board 03): a dot at each airport where an active aircraft is, labelled with
 * the airport and the aircraft there, the airport of the aircraft the list rests on ringed, and the opening view on the middle of the
 * fleet.
 */

import type { RouteMapAirport } from '@shared/ipc'
import type { GlobeAirport } from '../globe/RouteGlobe'
import { openingCentre, weightedMiddle, type LonLat } from '../globe/globe-geometry'

/** How many registrations an airport's label lists before it says how many more there are. */
const LABELLED_REGISTRATIONS = 3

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
 * @returns The airports, labelled "VHHH", then a line per registration (three at most, then "+2"), and the opening view.
 */
export function fleetGlobeInputs(
  aircraft: readonly FleetGlobeAircraft[],
  positions: readonly RouteMapAirport[],
  ringedIcao: string | null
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
    const shown = registrations.slice(0, LABELLED_REGISTRATIONS)
    const more = registrations.length - shown.length
    airports.push({
      position,
      label: [airport.icao, ...shown, ...(more > 0 ? [`+${more}`] : [])].join('\n'),
      isCurrent: airport.icao === ringedIcao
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
