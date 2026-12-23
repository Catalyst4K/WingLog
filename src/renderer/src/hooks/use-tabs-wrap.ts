/** Whether the header's tabs need a second line at this window width, which depends on the language, on which tabs are turned on and on the room
 * the window's buttons take. */

import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { windowControlsOverlay } from '@/lib/window-buttons'
import { useWindowMatches } from './use-narrow-window'

/**
 * What the header does about a wrap (folding tabs, giving them their own row) hides what made them wrap, so the widest window that wrapped is
 * kept: it is undone only in a wider one.
 *
 * @param listRef The tab list.
 * @param tabs What the tabs say and what sits beside them (useRoomBesideTabs): when that changes, they are measured afresh.
 * @param isMeasuring False while the answer isn't wanted yet: nothing is measured, and what was measured before is kept.
 * @returns Whether the tabs wrap at this window width.
 */
export function useTabsWrap(
  listRef: RefObject<HTMLDivElement | null>,
  tabs: string,
  isMeasuring = true
): boolean {
  const [wrapped, setWrapped] = useState({ tabs, width: 0 })
  const width = wrapped.tabs === tabs ? wrapped.width : 0
  const wraps = useWindowMatches(`(max-width: ${width}.99px)`)

  // A layout effect: an observer left running until after the next paint would measure tabs that are about to fold.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!isMeasuring || !list || typeof ResizeObserver === 'undefined') return undefined
    const measure = (): void => {
      // The fallback font is wider: what it measures is not what the pilot sees.
      if (document.fonts?.status === 'loading') return
      const first = list.firstElementChild as HTMLElement | null
      const last = list.lastElementChild as HTMLElement | null
      if (!first || !last || last.offsetTop <= first.offsetTop) return
      setWrapped((held) =>
        held.tabs === tabs && held.width >= window.innerWidth ? held : { tabs, width: window.innerWidth }
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    // A tab that appears can ask for a font not loaded yet, and its arrival need not resize the list.
    document.fonts?.addEventListener?.('loadingdone', measure)
    return () => {
      observer.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', measure)
    }
  }, [listRef, tabs, wraps, isMeasuring])

  return wraps
}

/**
 * What takes room from the tabs, as text that changes when it does: the width of the badges and lights, and whether the window's buttons are
 * over the page (macOS takes them away in full screen).
 *
 * @param badgesRef The badges and lights, sized to what they hold.
 * @returns The text.
 */
export function useRoomBesideTabs(badgesRef: RefObject<HTMLDivElement | null>): string {
  const [width, setWidth] = useState(0)
  const [hasButtons, setHasButtons] = useState(() => windowControlsOverlay()?.visible ?? false)

  useEffect(() => {
    const badges = badgesRef.current
    if (!badges || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setWidth(badges.offsetWidth))
    observer.observe(badges)
    return () => observer.disconnect()
  }, [badgesRef])

  useEffect(() => {
    const overlay = windowControlsOverlay()
    if (!overlay) return undefined
    const update = (): void => setHasButtons(overlay.visible)
    overlay.addEventListener('geometrychange', update)
    return () => overlay.removeEventListener('geometrychange', update)
  }, [])

  return `${width} ${hasButtons}`
}
