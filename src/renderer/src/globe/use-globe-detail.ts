/** What a globe loads after its first frame (docs globe-look.md): the terrain, and the finer coastlines once it is zoomed in. */

import { useEffect, useRef, type RefObject } from 'react'
import type { MultiPolygon } from 'geojson'
import { reportError } from '../report-error'
import { LAND, loadFineLand, needsFineLand } from './globe-land'
import { globeRelief } from './globe-relief'

/**
 * Draws the globe again when the terrain is ready or goes, and gives each frame the outlines for its size.
 *
 * @param redraw Asks for a frame.
 * @returns The land for a globe of the given radius in CSS pixels: the plain outlines until the finer ones have loaded.
 */
export function useGlobeDetail(redraw: RefObject<() => void>): RefObject<(radiusPx: number) => MultiPolygon> {
  const landFor = useRef<(radiusPx: number) => MultiPolygon>(() => LAND)
  useEffect(() => {
    let isLive = true
    let isAsked = false
    let fine: MultiPolygon | null = null
    const draw = (): void => {
      if (isLive) redraw.current()
    }
    landFor.current = (radiusPx) => {
      if (!needsFineLand(radiusPx)) return LAND
      if (!isAsked) {
        isAsked = true
        loadFineLand()
          .then((land) => {
            fine = land
            draw()
          })
          .catch((error: unknown) => reportError('globe: load the finer coastlines', error))
      }
      return fine ?? LAND
    }
    const stopListening = globeRelief().onChange(draw)
    return () => {
      isLive = false
      stopListening()
    }
  }, [redraw])
  return landFor
}
