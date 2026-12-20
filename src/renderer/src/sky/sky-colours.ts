/** The colours of the sky under every page (docs glass-shell.md, step 2): five stops in the day, blended between neighbours. */

import { blendColour, daySpan, localMinute } from './day-colours'

/** The three colours of the sky, top to horizon, as #RRGGBB. */
export interface SkyColours {
  top: string
  middle: string
  horizon: string
}

/** Light and dark sky colours at one stop of the day. */
interface SkyStop {
  light: SkyColours
  dark: SkyColours
}

/** The 06:00, 08:00, 13:00, 19:00 and 22:00 stops from the round 4 kit's day grid. */
const STOPS: readonly SkyStop[] = [
  {
    light: { top: '#C6CFE8', middle: '#EADCE2', horizon: '#F6D3BA' },
    dark: { top: '#121933', middle: '#352C49', horizon: '#66474A' }
  },
  {
    light: { top: '#BBD6EC', middle: '#E3E9EC', horizon: '#F3D9BD' },
    dark: { top: '#0F2239', middle: '#1A3450', horizon: '#3A4253' }
  },
  {
    light: { top: '#A8CBEA', middle: '#D9E7F1', horizon: '#EDF1EE' },
    dark: { top: '#0D2540', middle: '#183A5C', horizon: '#24496A' }
  },
  {
    light: { top: '#B5BCDD', middle: '#E8D2D8', horizon: '#F3C4A6' },
    dark: { top: '#111633', middle: '#372641', horizon: '#653934' }
  },
  {
    light: { top: '#B2BCD6', middle: '#D4D9E6', horizon: '#E1DEEA' },
    dark: { top: '#070C16', middle: '#14223A', horizon: '#2E2B48' }
  }
]

const MORNING = 1
const NIGHT = 4

/**
 * The sky at a minute of the day. Between two stops each colour is blended linearly by the minutes between them; from 22:00 to 06:00 night
 * blends to dawn. The theme keeps its lightness: light stays pale at night, dark stays deep by day.
 *
 * @param minuteOfDay Minutes since midnight, 0 up to (not including) 1440.
 * @param dark Whether the dark theme is on.
 * @returns The three colours.
 */
export function skyAtMinute(minuteOfDay: number, dark: boolean): SkyColours {
  const { from, to, fraction } = daySpan(minuteOfDay)
  const theme = dark ? 'dark' : 'light'
  const a = STOPS[from][theme]
  const b = STOPS[to][theme]
  return {
    top: blendColour(a.top, b.top, fraction),
    middle: blendColour(a.middle, b.middle, fraction),
    horizon: blendColour(a.horizon, b.horizon, fraction)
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
  return skyAtMinute(localMinute(date), dark)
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
