/** Local time and colour interpolation shared by the sky and the desktop basemap. */

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR
const HOURS = [6, 8, 13, 19, 22]
const STOPS = HOURS.map((hour) => hour * MINUTES_PER_HOUR)
const NIGHT = STOPS.length - 1

/**
 * @param date The computer's local time.
 * @returns The number of whole minutes since local midnight.
 */
export function localMinute(date: Date): number {
  return date.getHours() * MINUTES_PER_HOUR + date.getMinutes()
}

/**
 * @param minute Minutes since local midnight. The last span runs from 22:00 through midnight to 06:00.
 * @returns The indices of the surrounding colour stops and the fraction between them.
 */
export function daySpan(minute: number): { from: number; to: number; fraction: number } {
  let start = NIGHT
  for (let i = 0; i < STOPS.length && STOPS[i] <= minute; i++) start = i
  const to = (start + 1) % STOPS.length
  const elapsed = (minute - STOPS[start] + MINUTES_PER_DAY) % MINUTES_PER_DAY
  const length = (STOPS[to] - STOPS[start] + MINUTES_PER_DAY) % MINUTES_PER_DAY
  return { from: start, to, fraction: elapsed / length }
}

/**
 * @param from The colour at fraction 0, as #RRGGBB.
 * @param to The colour at fraction 1, as #RRGGBB.
 * @param fraction How far from `from` to `to`, 0 to 1.
 * @returns The blended colour as uppercase #RRGGBB.
 */
export function blendColour(from: string, to: string, fraction: number): string {
  let colour = '#'
  for (const offset of [1, 3, 5]) {
    const a = parseInt(from.slice(offset, offset + 2), 16)
    const b = parseInt(to.slice(offset, offset + 2), 16)
    colour += Math.round(a + (b - a) * fraction)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase()
  }
  return colour
}
