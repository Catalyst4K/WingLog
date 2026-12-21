/**
 * Home's glass fading while the globe is dragged (docs home-page.md, "Dragging the globe fades the glass"): both panels fade to about 15 %
 * over 150 ms when a drag starts and take no clicks while faded; 0.2 s after letting go they come back over 250 ms, and a new drag in
 * that wait cancels it. With reduced motion set, they hide and show without the fade (`motion-reduce:transition-none`).
 */

import { useEffect, useRef, useState } from 'react'

/** How long after letting go the glass waits before it comes back, in milliseconds. */
export const FADE_BACK_DELAY_MS = 200

/** The glass's classes: always, while faded, and while coming back. Tailwind classes, written out so the build keeps them. */
const ALWAYS = 'transition-opacity ease-out motion-reduce:transition-none'
const FADED = 'pointer-events-none opacity-15 duration-150'
const SHOWN = 'opacity-100 duration-250'

/**
 * @returns Whether the glass is faded, its classes, and the globe's drag callbacks.
 */
export function useGlassFade(): {
  faded: boolean
  glassClassName: string
  onDragStart: () => void
  onDragEnd: () => void
} {
  const [faded, setFaded] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancel = (): void => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => cancel, [])
  return {
    faded,
    glassClassName: `${ALWAYS} ${faded ? FADED : SHOWN}`,
    onDragStart: () => {
      cancel()
      setFaded(true)
    },
    onDragEnd: () => {
      cancel()
      timer.current = setTimeout(() => {
        timer.current = null
        setFaded(false)
      }, FADE_BACK_DELAY_MS)
    }
  }
}
