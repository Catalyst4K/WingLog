/**
 * The route globe's colours, worked out from the theme and the hour (docs globe-look.md, "The design"): the sea, land and coast start from
 * the maps' tones and the glow and shadow from the sky's, so the globe belongs to the page behind it at any time of day. The globe is drawn
 * on a canvas, which can't read CSS variables as it draws, so its colours live here. Ink and magenta are the page's own (`index.css`).
 */

import { basemapTones } from '../flight-map/map-palette'
import { blendColour } from '../sky/day-colours'
import { skyAtMinute } from '../sky/sky-colours'

export interface GlobePalette {
  /** The sea, lit from the upper left and deeper away from the light. */
  seaLit: string
  seaDeep: string
  land: string
  coast: string
  /** How strongly the terrain's shadows and highlights show, as multiples of the relief image's own. */
  reliefShadow: number
  reliefHighlight: number
  /** The shading away from the light, over land and sea: none, and at its strongest. */
  shadeClear: string
  shade: string
  /** The globe's edge line, towards the light and away from it. */
  rimLit: string
  rimFar: string
  /** The soft glow towards the light: against the globe, and faded out. */
  glow: string
  glowClear: string
  /** The soft shadow the globe throws on the sky, away from the light: against the globe, and faded out. */
  shadow: string
  shadowClear: string
  /** What happened: the routes, the airports and their labels. */
  ink: string
  /** The pale edging under each route, and the halo that lifts a label off the land. */
  routeEdge: string
  labelHalo: string
  /** The plan: the planned flight's dashed arc. */
  plan: string
}

/** The minute whose colours the globe takes when the background is Plain: 08:00 in light and 22:00 in dark, as the plain sky does. */
const PLAIN_MINUTE_LIGHT = 8 * 60
const PLAIN_MINUTE_DARK = 22 * 60

/**
 * @param dark Whether the dark theme is on.
 * @param minute Minutes since local midnight, or null when the background is Plain.
 * @returns The globe's colours.
 */
export function globePalette(dark: boolean, minute: number | null): GlobePalette {
  return dark ? darkPalette(minute ?? PLAIN_MINUTE_DARK) : lightPalette(minute ?? PLAIN_MINUTE_LIGHT)
}

/**
 * @param minute Minutes since local midnight.
 * @returns The light theme's colours.
 */
function lightPalette(minute: number): GlobePalette {
  const { sea, land, coast = land } = basemapTones(false, minute)
  const shadow = blendColour(skyAtMinute(minute, false).top, '#26385A', 0.75)
  return {
    seaLit: blendColour(sea, '#5F93BF', 0.22),
    seaDeep: blendColour(sea, '#3E6C9A', 0.55),
    land: blendColour(land, '#FFFFFF', 0.25),
    coast: withOpacity(blendColour(coast, '#4A6580', 0.4), 0.75),
    reliefShadow: 1.25,
    reliefHighlight: 1.2,
    shadeClear: withOpacity('#24395C', 0),
    shade: withOpacity('#24395C', 0.3),
    rimLit: withOpacity('#FFFFFF', 0.8),
    rimFar: withOpacity('#3E5C80', 0.35),
    glow: withOpacity('#FFFFFF', 0.34),
    glowClear: withOpacity('#FFFFFF', 0),
    shadow: withOpacity(shadow, 0.25),
    shadowClear: withOpacity(shadow, 0),
    ink: '#161512',
    routeEdge: 'rgba(255, 254, 251, 0.9)',
    labelHalo: '#f1eee6',
    plan: '#b3146f'
  }
}

/**
 * @param minute Minutes since local midnight.
 * @returns The dark theme's colours.
 */
function darkPalette(minute: number): GlobePalette {
  const { sea, land } = basemapTones(true, minute)
  const glow = blendColour(skyAtMinute(minute, true).middle, '#A9CDF2', 0.6)
  return {
    seaLit: blendColour(sea, '#4F86BC', 0.38),
    seaDeep: blendColour(sea, '#0A1220', 0.25),
    land: blendColour(land, '#55677C', 0.42),
    coast: withOpacity('#9DB4CB', 0.45),
    reliefShadow: 1.9,
    reliefHighlight: 2.6,
    shadeClear: withOpacity('#04070D', 0),
    shade: withOpacity('#04070D', 0.5),
    rimLit: withOpacity('#CFE4FA', 0.55),
    rimFar: withOpacity('#CFE4FA', 0.12),
    glow: withOpacity(glow, 0.225),
    glowClear: withOpacity(glow, 0),
    shadow: withOpacity('#000000', 0.36),
    shadowClear: withOpacity('#000000', 0),
    ink: '#f1eee6',
    routeEdge: 'rgba(16, 15, 14, 0.85)',
    labelHalo: '#1e1e1b',
    plan: '#e26aae'
  }
}

/**
 * @param colour The colour, as #RRGGBB.
 * @param opacity Its opacity, 0 to 1.
 * @returns The colour as `rgba(...)`. A gradient fades to its own colour at 0: fading to clear black greys it on the way.
 */
function withOpacity(colour: string, opacity: number): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16))
  return `rgba(${r}, ${g}, ${b}, ${opacity})`
}
