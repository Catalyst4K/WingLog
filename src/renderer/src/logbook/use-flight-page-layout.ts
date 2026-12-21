/** Where a Logbook flight page's parts sit over its map (board 14): the sheet's resting edge, and what the page covers of the map. */

import { useEffect, useState } from 'react'
import type { MapCover } from '../flight-map/map-layers'
import { useNarrowWindow } from '../hooks/use-narrow-window'

/** Where the sheet's top rests, in px from the page's top, before it is scrolled: board 14's 476 px from the window's top, less the header. */
export const SHEET_REST_PX = 420
/** The same at 760, where the headline spans the page: board 14's 600 px, less the header. */
export const SHEET_REST_NARROW_PX = 544
/** The gap, in px, between the page's edge and the headline, and between the headline and the map's buttons below it at 760. */
const GAP_PX = 16
/** The map's button column's width with its gap, in px: the route is framed clear of it. */
const BUTTONS_PX = 64
/** The legend chip's height with its gap above the sheet, in px: the route is framed clear of it. */
const LEGEND_PX = 40

/**
 * Follows an element's size as it changes.
 *
 * @returns The element's callback (as its ref), and its width and height (0 until measured, and where there is no ResizeObserver: a test environment).
 */
function useSize(): { onElement: (element: HTMLElement | null) => void; width: number; height: number } {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() =>
      setSize({ width: element.offsetWidth, height: element.offsetHeight })
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return { onElement: setElement, ...size }
}

/**
 * The page's layout: the sheet's resting edge, where the map's overlays start, and what the headline, the buttons and the sheet cover
 * of the map, so the flight is framed in the rest (wide: right of the headline; at 760: below it).
 *
 * @returns The callbacks for the page's and the headline's elements (as their refs), whether the window is narrow, the sheet's resting edge, the overlays' tops, and the
 *   map's `sheet` prop (FlightMap). Its cover is left out until the page is measured, so the map frames the flight once, then again only
 *   if the page's size changes.
 */
export function useFlightPageLayout(): {
  onPage: (element: HTMLElement | null) => void
  onHeadline: (element: HTMLElement | null) => void
  narrow: boolean
  restPx: number
  overlayTopPx: { left: number; right: number }
  sheet: { bottomPx: number; cover?: MapCover }
} {
  const narrow = useNarrowWindow()
  const page = useSize()
  const headline = useSize()
  const restPx = narrow ? SHEET_REST_NARROW_PX : SHEET_REST_PX
  const headlineBottom = GAP_PX + headline.height
  const bottomPx = Math.max(0, page.height - restPx)
  const measured = page.height > 0 && headline.height > 0
  const cover = measured
    ? {
        top: narrow ? headlineBottom : 0,
        right: BUTTONS_PX,
        bottom: bottomPx + LEGEND_PX,
        left: narrow ? 0 : GAP_PX + headline.width
      }
    : undefined
  return {
    onPage: page.onElement,
    onHeadline: headline.onElement,
    narrow,
    restPx,
    overlayTopPx: { left: headlineBottom + GAP_PX / 2, right: narrow ? headlineBottom + GAP_PX / 2 : GAP_PX },
    sheet: { bottomPx, cover }
  }
}
