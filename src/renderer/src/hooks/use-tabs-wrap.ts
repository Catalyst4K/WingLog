/** Whether the header's tabs need a second line at this window width, which depends on the language and on which tabs are turned on. */

import { useEffect, useRef, useState, type RefObject } from 'react'
import { useWindowMatches } from './use-narrow-window'

/**
 * Folding the tabs hides what made them wrap, so the widest window that wrapped is kept: they unfold only in a wider one.
 *
 * @param tabs What the tabs say: other tabs are measured afresh.
 * @returns The tab list's ref, and whether its less-used tabs should fold.
 */
export function useTabsWrap(tabs: string): { listRef: RefObject<HTMLDivElement | null>; wraps: boolean } {
  const listRef = useRef<HTMLDivElement>(null)
  const [wrapped, setWrapped] = useState({ tabs, width: 0 })
  const width = wrapped.tabs === tabs ? wrapped.width : 0
  const wraps = useWindowMatches(`(max-width: ${width}px)`)

  useEffect(() => {
    const list = listRef.current
    if (!list || typeof ResizeObserver === 'undefined') return undefined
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
  }, [tabs, wraps])

  return { listRef, wraps }
}
