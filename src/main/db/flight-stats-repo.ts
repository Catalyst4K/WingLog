/**
 * The Logbook's and Fleet's totals, worked out from the completed flights when asked, never stored (hours and cycles are derived, as ranks
 * will be). Split from flight-repo.ts to keep that file under the size limit; step 5 of winglog-backend's docs/plans/virtual-airline.md gives
 * the logbook total an airline filter here.
 */
import { greatCircleDistanceNm } from '../airports/airport-search'
import type { FleetStats, LogbookStats } from '@shared/ipc'
import type { WingLogDb } from './client'
import { listCompletedFlights } from './flight-repo'
import { aircraft } from './schema'

/** Logbook's summary row above the flight table. totalNm is great-circle dep→arr
 *  distance (airport-search.ts), not the actual flown track — good enough for a summary
 *  total, and unlike a flown-route length, available for a CSV-imported flight too.
 *
 * @param db The database.
 * @param airlineId Optional filter for Personal or an airline.
 * @returns The number of flights, total block minutes and total distance.
 */
export function getLogbookStats(db: WingLogDb, airlineId?: number | null): LogbookStats {
  const completed = listCompletedFlights(db, airlineId)
  const totalBlockMinutes = completed.reduce((sum, f) => sum + (f.blockMinutes ?? 0), 0)
  const totalNm = completed.reduce((sum, f) => sum + (greatCircleDistanceNm(f.depIcao, f.arrIcao) ?? 0), 0)
  return { totalFlights: completed.length, totalBlockMinutes, totalNm }
}

/**
 * One row per aircraft with a completed flight, derived live from `flight` rather than
 * `Aircraft.totalHours`/`totalCycles` — nothing currently writes to those columns, so
 * they can't be trusted as a running total. Aircraft with no completed flights are
 * omitted rather than shown with zeroes.
 *
 * @param db The database.
 * @returns One row per aircraft, by registration.
 */
export function getFleetStats(db: WingLogDb): FleetStats[] {
  const completed = listCompletedFlights(db) // newest first
  const aircraftById = new Map(
    db
      .select()
      .from(aircraft)
      .all()
      .map((row) => [row.id, row.registration])
  )

  const byAircraft = new Map<number, FleetStats>()
  for (const f of completed) {
    if (f.aircraftId == null) continue // free flight tracked with no fleet aircraft
    const registration = aircraftById.get(f.aircraftId)
    if (!registration) continue // orphaned flight row, e.g. its aircraft was deleted

    const existing = byAircraft.get(f.aircraftId)
    if (existing) {
      existing.totalHours += (f.blockMinutes ?? 0) / 60
      existing.totalCycles += 1
    } else {
      byAircraft.set(f.aircraftId, {
        aircraftId: f.aircraftId,
        registration,
        totalHours: (f.blockMinutes ?? 0) / 60,
        totalCycles: 1,
        lastArrIcao: f.arrIcao,
        lastFlightInUtc: f.actualInUtc
      })
    }
  }
  return [...byAircraft.values()].sort((a, b) => a.registration.localeCompare(b.registration))
}
