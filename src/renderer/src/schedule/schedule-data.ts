/** Schedule grouping and aircraft location. */
import type { Aircraft, FleetStats, ScheduledFlight } from '@shared/ipc'

/**
 * @param rows The schedule, soonest first.
 * @returns Flights grouped by UTC day in their original order.
 */
export function scheduleDays(rows: ScheduledFlight[]): Map<string, ScheduledFlight[]> {
  const days = new Map<string, ScheduledFlight[]>()
  for (const row of rows) {
    const day = row.scheduledOutUtc.slice(0, 10)
    const group = days.get(day)
    if (group) group.push(row)
    else days.set(day, [row])
  }
  return days
}

/**
 * @param rows The schedule, soonest first.
 * @param aircraft The selected aircraft.
 * @param stats The aircraft's flight history.
 * @param out The proposed time in UTC.
 * @param id The flight being edited, when applicable.
 * @returns The aircraft's predicted airport, if known.
 */
export function expectedAirport(
  rows: ScheduledFlight[],
  aircraft: Aircraft,
  stats: FleetStats[],
  out: string,
  id?: number
): string | null {
  let before: ScheduledFlight | undefined
  for (const row of rows) {
    if (row.aircraftId !== aircraft.id || row.id === id) continue
    if (row.scheduledOutUtc < out || (row.scheduledOutUtc === out && row.id < (id ?? Infinity))) {
      before = row
    }
  }
  return (
    before?.arrIcao ??
    aircraft.currentIcao ??
    stats.find((row) => row.aircraftId === aircraft.id)?.lastArrIcao ??
    null
  )
}
