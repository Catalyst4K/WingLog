/** The colours of the sky under every page (docs glass-shell.md, step 2): five stops in the day, blended between neighbours. */

/** The three colours of the sky, top to horizon, as #RRGGBB. */
export interface SkyColours {
  top: string
  middle: string
  horizon: string
}

/** One stop of the day: the minute of the day it is exact at, and its colours in light and in dark. */
interface SkyStop {
  minute: number
  light: SkyColours
  dark: SkyColours
}

const hm = (hours: number): number => hours * 60

/** The five stops, in order through the day (from the round 4 kit's day grid). Night, the last, runs on to dawn the next morning. */
const STOPS: readonly SkyStop[] = [
  {
    minute: hm(6),
    light: { top: '#C6CFE8', middle: '#EADCE2', horizon: '#F6D3BA' },
    dark: { top: '#121933', middle: '#352C49', horizon: '#66474A' }
  },
  {
    minute: hm(8),
    light: { top: '#BBD6EC', middle: '#E3E9EC', horizon: '#F3D9BD' },
    dark: { top: '#0F2239', middle: '#1A3450', horizon: '#3A4253' }
  },
  {
    minute: hm(13),
    light: { top: '#A8CBEA', middle: '#D9E7F1', horizon: '#EDF1EE' },
    dark: { top: '#0D2540', middle: '#183A5C', horizon: '#24496A' }
  },
  {
    minute: hm(19),
    light: { top: '#B5BCDD', middle: '#E8D2D8', horizon: '#F3C4A6' },
    dark: { top: '#111633', middle: '#372641', horizon: '#653934' }
  },
  {
    minute: hm(22),
    light: { top: '#B2BCD6', middle: '#D4D9E6', horizon: '#E1DEEA' },
    dark: { top: '#070C16', middle: '#14223A', horizon: '#2E2B48' }
  }
]

const MINUTES_IN_DAY = 24 * 60
const MORNING = 1
const NIGHT = 4

/**
 * Blends two #RRGGBB colours.
 *
 * @param from The colour at fraction 0.
 * @param to The colour at fraction 1.
 * @param fraction How far from `from` to `to`, 0 to 1.
 * @returns The blend, as upper-case #RRGGBB.
 */
function blend(from: string, to: string, fraction: number): string {
  let out = '#'
  for (const offset of [1, 3, 5]) {
    const a = parseInt(from.slice(offset, offset + 2), 16)
    const b = parseInt(to.slice(offset, offset + 2), 16)
    out += Math.round(a + (b - a) * fraction)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase()
  }
  return out
}

/**
 * The sky at a minute of the day. Between two stops each colour is blended linearly by the minutes between them; from 22:00 to 06:00 night
 * blends to dawn. The theme keeps its lightness: light stays pale at night, dark stays deep by day.
 *
 * @param minuteOfDay Minutes since midnight, 0 up to (not including) 1440.
 * @param dark Whether the dark theme is on.
 * @returns The three colours.
 */
export function skyAtMinute(minuteOfDay: number, dark: boolean): SkyColours {
  const after = [...STOPS.keys()].filter((i) => STOPS[i].minute <= minuteOfDay).pop() ?? NIGHT
  const next = (after + 1) % STOPS.length
  // Night is the one span that crosses midnight: count its minutes from 22:00.
  const sinceStart = (minuteOfDay - STOPS[after].minute + MINUTES_IN_DAY) % MINUTES_IN_DAY
  const length = (STOPS[next].minute - STOPS[after].minute + MINUTES_IN_DAY) % MINUTES_IN_DAY
  const fraction = sinceStart / length
  const theme = dark ? 'dark' : 'light'
  const a = STOPS[after][theme]
  const b = STOPS[next][theme]
  return {
    top: blend(a.top, b.top, fraction),
    middle: blend(a.middle, b.middle, fraction),
    horizon: blend(a.horizon, b.horizon, fraction)
  }
}

/**
 * The sky for a moment on this computer's clock.
 *
 * @param date The moment; its local hours and minutes are used (never the sim's time).
 * @param dark Whether the dark theme is on.
 * @returns The three colours.
 */
export function skyColours(date: Date, dark: boolean): SkyColours {
  return skyAtMinute(date.getHours() * 60 + date.getMinutes(), dark)
}

/**
 * The sky that never moves (Background: Plain): the 08:00 sky in light and the 22:00 sky in dark.
 *
 * @param dark Whether the dark theme is on.
 * @returns The three colours.
 */
export function plainSky(dark: boolean): SkyColours {
  return STOPS[dark ? NIGHT : MORNING][dark ? 'dark' : 'light']
}

/**
 * The CSS for a sky: a vertical gradient, the middle colour at 55 %.
 *
 * @param sky The three colours.
 * @returns A `linear-gradient(...)` value.
 */
export function skyGradient(sky: SkyColours): string {
  return `linear-gradient(to bottom, ${sky.top} 0%, ${sky.middle} 55%, ${sky.horizon} 100%)`
}
