/** How the Schedule says its days, the wait for the next flight, and a flight's name. */

const MINUTE_MS = 60_000
const HOUR_MIN = 60
const DAY_MIN = 24 * HOUR_MIN
const DAY_MS = DAY_MIN * MINUTE_MS
/** Past this many days away a weekday no longer says which one, so the year is shown. */
const NEAR_DAYS = 180

/**
 * The language to write dates in: the computer's own form of the app's language when it has one ("Fri 18 Dec" in the UK, where plain
 * English gives "Fri, Dec 18"), else the app's language.
 *
 * @param language The app's language.
 * @param preferred The window's languages. The first is the one Electron runs in (US English on a UK computer), so a later one counts first.
 * @returns A language tag for `Intl`.
 */
export function dateLanguage(language: string, preferred: readonly string[] = navigator.languages): string {
  const speaks = (tag: string): boolean => tag.split('-')[0] === language
  return preferred.slice(1).find(speaks) ?? preferred.find(speaks) ?? language
}

function capitalised(text: string, language: string): string {
  return text.charAt(0).toLocaleUpperCase(language) + text.slice(1)
}

/**
 * @param day A UTC day, as `2026-12-18`.
 * @param nowMs The time now.
 * @param language The language to write it in.
 * @returns The day's name and its date: "Today" and "Fri 18 Dec", then "Tomorrow", then "Sunday" and "20 Dec".
 */
export function dayHeading(day: string, nowMs: number, language: string): { name: string; date: string } {
  const date = new Date(`${day}T00:00:00Z`)
  const daysAway = Math.round(date.getTime() / DAY_MS) - Math.floor(nowMs / DAY_MS)
  const near = daysAway === 0 || daysAway === 1
  const name = near
    ? new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(daysAway, 'day')
    : new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(date)
  return {
    name: capitalised(name, language),
    date: new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
      ...(near && { weekday: 'short' }),
      ...(Math.abs(daysAway) > NEAR_DAYS && { year: 'numeric' })
    }).format(date)
  }
}

/**
 * @param ms How long until the flight leaves.
 * @param language The language for a wait of days.
 * @returns "45 min", "1 h 10", or "3 days" once it is a day or more away.
 */
export function formatWait(ms: number, language: string): string {
  const minutes = Math.floor(ms / MINUTE_MS)
  if (minutes < HOUR_MIN) return `${minutes} min`
  if (minutes < DAY_MIN) {
    return `${Math.floor(minutes / HOUR_MIN)} h ${String(minutes % HOUR_MIN).padStart(2, '0')}`
  }
  const days = Math.floor(minutes / DAY_MIN)
  return new Intl.NumberFormat(language, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(days)
}

/**
 * @param code The airline's or operator's ICAO code, if any.
 * @param number The flight number as it is stored, normally without the code.
 * @returns The two together ("LTX201"), or null when there is no number.
 */
export function flightCode(code: string | null | undefined, number: string | null): string | null {
  if (!number) return null
  return code && !number.startsWith(code) ? code + number : number
}

/**
 * @param text What was typed for a time.
 * @returns It as `HH:MM` ("1420", "9:05" and "14:20" are all understood), or null when it isn't a time.
 */
export function parseTime(text: string): string | null {
  const match = /^(\d{1,2}):?(\d{2})$/.exec(text.trim())
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null
  return `${match[1].padStart(2, '0')}:${match[2]}`
}
