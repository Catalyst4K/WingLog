/**
 * Where a list's globe sits (docs glass-lists.md, boards 03 and 12): in a wide window, large and to the right, its left half under the
 * list's glass column; in a narrow window, centred in its own box under the list.
 */

import type { GlobeLayout } from './RouteGlobe'

/** The globe's radius as a share of the page's height, and at most of its width (board 03 at 1280 by 822: about 450). */
const WIDE_RADIUS_SHARE_OF_HEIGHT = 0.55
const WIDE_RADIUS_SHARE_OF_WIDTH = 0.36
/** How far the centre sits in from the right edge, as a share of the radius: the globe's right side runs off the page a little. */
const WIDE_CENTRE_FROM_RIGHT = 0.74
/** The centre's height as a share of the page's. */
const WIDE_CENTRE_SHARE_OF_HEIGHT = 0.47

/** The list, its globe and its totals keep to this width in the middle of a wider page, in CSS pixels. */
const LIST_COMPOSITION_MAX_PX = 1600

/**
 * The space at each side of the list, globe and totals on a very wide page. The globe is drawn across it, so nothing cuts it off.
 *
 * @param width The page's width, in CSS pixels.
 * @returns The width of one side, in CSS pixels: 0 until the page is wider than 1600.
 */
export function listSideSpace(width: number): number {
  return Math.max(0, (width - LIST_COMPOSITION_MAX_PX) / 2)
}

/** In a narrow window, the globe's radius at most, its gap above, and its smallest gap at the sides, in CSS pixels. */
export const LIST_NARROW_MAX_RADIUS_PX = 300
const NARROW_TOP_GAP_PX = 24
const NARROW_SIDE_GAP_PX = 20

/**
 * Where the globe sits behind a list in a wide window.
 *
 * @param width The page's width, in CSS pixels.
 * @param height The page's height, in CSS pixels.
 * @returns The globe's centre and radius.
 */
export function listWideLayout(width: number, height: number): GlobeLayout {
  const side = listSideSpace(width)
  const inner = width - 2 * side
  const r = Math.max(0, Math.min(height * WIDE_RADIUS_SHARE_OF_HEIGHT, inner * WIDE_RADIUS_SHARE_OF_WIDTH))
  return { cx: width - side - r * WIDE_CENTRE_FROM_RIGHT, cy: height * WIDE_CENTRE_SHARE_OF_HEIGHT, r }
}

/**
 * Where the globe sits under a list in a narrow window: centred at the top of its box.
 *
 * @param width The box's width, in CSS pixels.
 * @returns The globe's centre and radius.
 */
export function listNarrowLayout(width: number): GlobeLayout {
  const r = Math.max(0, Math.min(LIST_NARROW_MAX_RADIUS_PX, width / 2 - NARROW_SIDE_GAP_PX))
  return { cx: width / 2, cy: NARROW_TOP_GAP_PX + r, r }
}
