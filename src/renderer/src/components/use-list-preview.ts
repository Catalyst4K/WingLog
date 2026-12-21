/** Responsive list preview and focus controls for the stacked globe. */

import { useLayoutEffect, useRef } from 'react'
import { useWindowMatches } from '../hooks/use-narrow-window'

/**
 * @returns A ref for the globe's focus target and a handler that brings the target into view.
 */
export function useGlobeTarget(): {
  globeTarget: React.RefObject<HTMLDivElement | null>
  showGlobe: () => void
} {
  const globeTarget = useRef<HTMLDivElement>(null)
  return {
    globeTarget,
    showGlobe: () => {
      globeTarget.current?.focus({ preventScroll: true })
      globeTarget.current?.scrollIntoView({ block: 'start' })
    }
  }
}

/**
 * @param narrow Whether the globe stacks under the list.
 * @param expanded Whether the user asked to see all rows.
 * @returns The preview size and the current row limit.
 */
export function useListPreview(
  narrow: boolean,
  expanded: boolean
): {
  previewRows: number
  rowLimit: number | undefined
} {
  const previewRows = useWindowMatches('(max-height: 679px)') ? 4 : 7
  return { previewRows, rowLimit: narrow && !expanded ? previewRows : undefined }
}

/**
 * @param stacked Whether the page or the table body owns scrolling.
 * @param savedScrollRef The scroll positions kept by the view while opening details.
 * @returns The page ref and a handler that records the active scroller's position.
 */
export function useListScroll(
  stacked: boolean,
  savedScrollRef: React.RefObject<{ page: number; table: number }>
): {
  pageRef: React.RefObject<HTMLDivElement | null>
  rememberScroll: (event: React.UIEvent<HTMLDivElement>) => void
} {
  const pageRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const page = pageRef.current
    const table = page?.querySelector('[data-testid="list-column-body"]')
    if (stacked && page) page.scrollTop = savedScrollRef.current.page
    if (!stacked && table) table.scrollTop = savedScrollRef.current.table
  }, [savedScrollRef, stacked])

  function rememberScroll(event: React.UIEvent<HTMLDivElement>): void {
    const scroller = event.target
    if (!(scroller instanceof HTMLElement)) return
    if (stacked && scroller === pageRef.current) savedScrollRef.current.page = scroller.scrollTop
    if (!stacked && scroller.dataset.testid === 'list-column-body') {
      savedScrollRef.current.table = scroller.scrollTop
    }
  }
  return { pageRef, rememberScroll }
}
