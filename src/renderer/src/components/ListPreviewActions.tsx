/** Actions for short lists whose globe is stacked below the rows. */

import { useTranslation } from 'react-i18next'
import { Button } from './ui/button'
import { useListScroll } from './use-list-preview'
import { cn } from '@/lib/utils'

/**
 * @param props The row counts, expansion state and the globe action when there is a globe.
 * @returns The actions for the preview.
 */
export function ListPreviewActions(props: {
  count: number
  previewRows: number
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  onShowGlobe?: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-2 empty:hidden">
      {props.count > props.previewRows && (
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={props.expanded}
          onClick={() => props.onExpandedChange(!props.expanded)}
        >
          {props.expanded ? t('lists.collapse') : t('lists.showAll', { count: props.count })}
        </Button>
      )}
      {props.onShowGlobe && (
        <Button size="sm" variant="ghost" onClick={props.onShowGlobe}>
          {t('lists.viewGlobe')}
        </Button>
      )}
    </div>
  )
}

/**
 * @param props The list, its globe and the focus target for the stacked layout.
 * @returns The shared list page layout.
 */
export function ListPageLayout({
  globeRef,
  savedScrollRef,
  ...props
}: {
  title: string
  column: React.ReactNode
  globe: React.ReactNode
  narrow: boolean
  wide?: boolean
  globeRef: React.RefObject<HTMLDivElement | null>
  savedScrollRef: React.RefObject<{ page: number; table: number }>
}): React.JSX.Element {
  const { pageRef, rememberScroll } = useListScroll(props.narrow, savedScrollRef)
  return (
    <div
      ref={pageRef}
      data-testid="list-page"
      onScrollCapture={rememberScroll}
      className={cn(
        '@container h-full',
        props.narrow ? 'overflow-y-auto pb-4' : 'relative overflow-hidden',
        // Past 1600 px the list and totals stay together in the middle (as listSideSpace places the globe); the page keeps its full
        // width, so its edge never cuts the globe.
        !props.narrow && !props.wide && '[--list-inset:max(1rem,calc(50%-784px))]'
      )}
    >
      <h1 className="sr-only">{props.title}</h1>
      {!props.narrow && props.globe}
      {props.column}
      {props.narrow && props.globe && (
        <div ref={globeRef} tabIndex={-1} className="relative outline-none">
          {props.globe}
        </div>
      )}
    </div>
  )
}
