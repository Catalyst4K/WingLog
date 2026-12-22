/** Draws a canvas again for the two things it reads that React does not: the screen's scaling and the fonts arriving. */
import { useEffect, type RefObject } from 'react'

/**
 * @param redraw Asks for a frame.
 */
export function useRedrawOnScreenChange(redraw: RefObject<() => void>): void {
  useEffect(() => {
    let live = true
    const draw = (): void => {
      if (live) redraw.current()
    }
    // Moving the window to a screen scaled differently changes no size, only the ratio. Watched again from each new ratio.
    let watched: MediaQueryList | undefined
    const watch = (): void => {
      if (typeof window.matchMedia !== 'function') return
      watched = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      watched.addEventListener?.('change', changed, { once: true })
    }
    const changed = (): void => {
      watch()
      draw()
    }
    watch()
    document.fonts?.ready.then(draw).catch(() => undefined) // no fonts to wait for: the first frame stands
    return () => {
      live = false
      watched?.removeEventListener?.('change', changed)
    }
  }, [redraw])
}
