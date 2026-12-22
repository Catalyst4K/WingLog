/** Formatting shared by the Logbook list and a flight's detail page. */

import type { Flight, FlightTimes, LogbookFlight } from '@shared/ipc'
import { formatClock, formatDay } from '../format-day'

/**
 * A finished flight's date and time.
 *
 * @param iso An ISO timestamp, or null.
 * @param times UTC or this computer's time.
 * @returns "17 Dec 2026 · 08:14 UTC", or a dash when there is none.
 */
export function formatFlightDate(iso: string | null, times: FlightTimes): string {
  return iso ? `${formatDay(iso, times)} · ${formatClock(iso, times)}` : '—'
}

/**
 * A flight actually tracked live through free-flight-tracking.md, not a dispatched one and
 * not a CSV import — neither of those two other origins is directly recorded on the row, so
 * this infers it from the two things that are: no OFP (`hasOfp` false, same as a CSV import)
 * *and* a real liftoff was recorded (`actualOffUtc` set, which a CSV import never has —
 * logbook-import.ts's createHistoricalFlight only ever supplies block-time timestamps, not
 * off/on). A free flight that never left the ground before "Finish & save" won't show the
 * badge — an acceptable miss for what's purely a display label, not something anything else
 * depends on.
 *
 * @param flight The flight.
 * @returns True if it was tracked without a SimBrief plan.
 */
export function isFreeFlight(flight: LogbookFlight | Flight): boolean {
  const hasOfp = 'hasOfp' in flight ? flight.hasOfp : flight.ofpJson != null
  return !hasOfp && flight.actualOffUtc != null
}
