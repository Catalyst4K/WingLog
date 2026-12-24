/** What the route globe's canvas listens to outside React's events: its box changing size, and the wheel. */

import { useEffect, useRef } from 'react'

/**
 * Draws again whenever the globe's box changes size.
 *
 * @param boxRef The box.
 * @param canvasRef The canvas in it.
 * @param onResize Draws the globe again.
 */
export function useCanvasSize(
  boxRef: React.RefObject<HTMLDivElement | null>,
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  onResize: () => void
): void {
  const latest = useRef(onResize)
  useEffect(() => {
    latest.current = onResize
  })
  useEffect(() => {
    const box = boxRef.current
    if (!box || !canvasRef.current) return undefined
    latest.current()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => latest.current())
    observer.observe(box)
    // Home's panels cover part of the globe, and one can grow after it is drawn (the next flight arriving).
    box
      .closest('[data-home-globe-page]')
      ?.querySelectorAll('[data-home-globe-panel]')
      .forEach((panel) => observer.observe(panel))
    return () => observer.disconnect()
  }, [boxRef, canvasRef])
}

/**
 * Zooms on a scroll over the canvas. Listened for directly, not through React, whose wheel listener can't stop the page scrolling too.
 *
 * @param canvasRef The canvas.
 * @param onZoom Called with each wheel event, to zoom (and stop the page scrolling) or to let it scroll.
 */
export function useWheelZoom(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  onZoom: (event: WheelEvent) => void
): void {
  const latest = useRef(onZoom)
  useEffect(() => {
    latest.current = onZoom
  })
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const onWheel = (event: WheelEvent): void => latest.current(event)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [canvasRef])
}
