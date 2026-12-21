/** The Schedule's routes on its globe, and how long each is. */
import type { ScheduledFlight } from '@shared/ipc'
import { greatCircleNm } from '@shared/geo'
import type { LonLat } from '../globe/globe-geometry'
import { useAirportPositions } from '../globe/use-airport-positions'
import {
  logbookGlobeInputs,
  routeCentre,
  routeMapPositions,
  type LogbookGlobeInputs
} from '../logbook/logbook-globe'

/**
 * @param rows The flights shown.
 * @param pinned The flight the globe rests on, if it is one of them.
 * @returns What the globe draws, and a flight's middle and great-circle distance (null until both airports are known).
 */
export function useScheduleGlobe(
  rows: ScheduledFlight[],
  pinned: ScheduledFlight | undefined
): {
  globe: LogbookGlobeInputs
  centreOf: (row: ScheduledFlight) => LonLat | null
  distanceNm: (row: ScheduledFlight) => number | null
} {
  const positions = useAirportPositions([...new Set(rows.flatMap((r) => [r.depIcao, r.arrIcao]))], 'Schedule')
  const airports = new Map(positions.map((a) => [a.icao, a]))
  const map = {
    skippedRoutes: 0,
    routes: rows.flatMap((row) => {
      const a = airports.get(row.depIcao)
      const b = airports.get(row.arrIcao)
      return a && b ? [{ a, b, flights: 1, lastFlownUtc: null }] : []
    })
  }
  const at = routeMapPositions(map)
  return {
    globe: logbookGlobeInputs(
      map,
      pinned ? { kind: 'route', dep: pinned.depIcao, arr: pinned.arrIcao } : null
    ),
    centreOf: (row) => routeCentre(at, row.depIcao, row.arrIcao),
    distanceNm: (row) => {
      const a = airports.get(row.depIcao)
      const b = airports.get(row.arrIcao)
      return a && b ? greatCircleNm(a, b) : null
    }
  }
}
