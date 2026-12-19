/**
 * The route globe's colours, per theme: the boards' tokens (glass round 4, board 02; the generator's `GLOBE_LIGHT` and `GLOBE_DARK`).
 * The globe is drawn on a canvas, which can't read CSS variables as it draws, so its colours live here, the way `map-palette.ts` holds
 * the maps'. Ink and magenta are the page's own (`index.css`).
 */

export interface GlobePalette {
  /** The sea, lit from the upper left and deeper towards the edge. */
  seaLit: string
  seaDeep: string
  /** The darkening at the globe's edge, over land and sea, at its strongest. */
  limb: string
  /** The soft glow round the globe. */
  halo: string
  graticule: string
  land: string
  coast: string
  /** What happened: the routes, the airports and their labels. */
  ink: string
  /** The pale edging under each route, and the halo that lifts a label off the land. */
  routeEdge: string
  labelHalo: string
  /** The plan: the planned flight's dashed arc. */
  plan: string
}

const LIGHT: GlobePalette = {
  seaLit: '#cfe4f2',
  seaDeep: '#86afcf',
  limb: 'rgba(60, 90, 115, 0.28)',
  halo: 'rgba(156, 196, 228, 0.55)',
  graticule: 'rgba(157, 189, 214, 0.55)',
  land: '#f1eee6',
  coast: '#8fa6b6',
  ink: '#161512',
  routeEdge: 'rgba(255, 254, 251, 0.9)',
  labelHalo: '#f1eee6',
  plan: '#b3146f'
}

const DARK: GlobePalette = {
  seaLit: '#24507a',
  seaDeep: '#0a1a2b',
  limb: 'rgba(0, 0, 0, 0.55)',
  halo: 'rgba(61, 125, 191, 0.55)',
  graticule: 'rgba(33, 70, 106, 0.9)',
  land: '#1e1e1b',
  coast: '#3b4044',
  ink: '#f1eee6',
  routeEdge: 'rgba(16, 15, 14, 0.85)',
  labelHalo: '#1e1e1b',
  plan: '#e26aae'
}

/**
 * @param dark Whether the dark theme is on.
 * @returns The globe's colours for the theme.
 */
export function globePalette(dark: boolean): GlobePalette {
  return dark ? DARK : LIGHT
}
