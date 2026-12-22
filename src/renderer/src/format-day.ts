/**
 * A finished flight's day and time, in the app's language and in UTC or this computer's own time, as the pilot chose (boards 05 and 12:
 * "17 Dec 2026"). The clock has 24 hours in every language.
 */

import type { FlightTimes } from '@shared/ipc'
import { appLocale } from './app-locale'

/**
 * @param times The pilot's choice.
 * @returns The time zone for `Intl`: none for this computer's own.
 */
export function timeZoneFor(times: FlightTimes): string | undefined {
  return times === 'utc' ? 'UTC' : undefined
}

/**
 * @param iso An ISO timestamp, or null.
 * @param times UTC or this computer's time.
 * @returns The day, or a dash when there is none.
 */
export function formatDay(iso: string | null, times: FlightTimes): string {
  return iso
    ? new Date(iso).toLocaleDateString(appLocale(), {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: timeZoneFor(times)
      })
    : '—'
}

/**
 * @param iso An ISO timestamp.
 * @param times UTC or this computer's time.
 * @returns The time and its zone, such as "08:14 UTC" or "09:14 BST".
 */
export function formatClock(iso: string, times: FlightTimes): string {
  return new Date(iso).toLocaleTimeString(appLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: timeZoneFor(times),
    timeZoneName: 'short'
  })
}
