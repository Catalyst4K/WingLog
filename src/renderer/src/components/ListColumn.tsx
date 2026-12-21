/** The shared glass list, with totals placed beside it when there is room. */

import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/** 688 px for the list, 360 px for the globe, and 32 px for the page insets. */
export const LIST_STACK_WIDTH = 1080

/**
 * @param props The header, the list, the count card, whether the column fills the page, whether the window is narrow, and the label for
 *   assistive technology.
 * @returns The element.
 */
export function ListColumn(props: {
  /** What stays above the list: the tabs and the page's buttons. */
  header?: React.ReactNode
  children: React.ReactNode
  /** The card at the top right: Fleet's aircraft and airports, the Logbook's flights, hours and nm. */
  countCard?: React.ReactNode
  /** True for the Stats tab: the column takes the page's width and the count card goes. */
  wide?: boolean
  /** True in a narrow window: the column is in the page's flow and the page scrolls. */
  narrow?: boolean
  label?: string
  className?: string
}): React.JSX.Element {
  const column = useRef<HTMLElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const [inline, setInline] = useState(true)
  const showCount = Boolean(props.countCard) && !props.wide

  useLayoutEffect(() => {
    const list = column.current
    const totals = card.current
    const page = list?.parentElement
    if (!list || !totals || !page || props.narrow || typeof ResizeObserver === 'undefined') return

    // Both placements use the same intrinsic width and border, so moving the card cannot change the fit.
    const measure = (): void => {
      const available = page.clientWidth - list.offsetWidth - 2 * list.offsetLeft
      setInline(available < totals.offsetWidth + 16)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(page)
    observer.observe(list)
    observer.observe(totals)
    measure()
    return () => observer.disconnect()
  }, [inline, props.narrow, showCount])

  const countInHeader = props.narrow || inline
  const count = showCount && (
    <div
      ref={card}
      data-testid="list-count-card"
      className={
        countInHeader
          ? cn('w-max shrink-0 border border-transparent px-4 pt-2', props.narrow && 'max-w-full')
          : 'glass-panel absolute top-4 right-[var(--list-inset,1rem)] z-10 w-max px-4 py-2.5'
      }
    >
      {props.countCard}
    </div>
  )

  return (
    <>
      <section
        ref={column}
        aria-label={props.label}
        data-testid="list-column"
        className={cn(
          'glass-panel z-10 flex min-h-0 flex-col',
          props.narrow
            ? 'relative mx-4 mt-4'
            : cn(
                'absolute top-4 left-[var(--list-inset,1rem)] max-h-[calc(100%-2rem)] overflow-hidden',
                props.wide ? 'right-4' : 'w-[clamp(688px,57%,860px)] max-w-[calc(100%-392px)]'
              ),
          props.className
        )}
      >
        {props.header && <div className="shrink-0 px-4 pt-3">{props.header}</div>}
        {countInHeader && count}
        <div
          data-testid="list-column-body"
          className={cn('px-4 pt-2 pb-3', !props.narrow && 'min-h-0 flex-1 overflow-y-auto')}
        >
          {props.children}
        </div>
      </section>
      {!countInHeader && count}
    </>
  )
}
