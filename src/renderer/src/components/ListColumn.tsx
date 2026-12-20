/**
 * The glass column a list sits in, down the left from just below the header, over a globe (docs glass-lists.md, boards 03 and 12): 724 px
 * wide on the 1280 board, and the page's width less its margins when the window is narrower. It is as tall as its list, up to the page's
 * height, and the list scrolls inside it under a header that stays put (the tabs, the page's buttons, and the airline chips when
 * `virtual-airline.md` adds them). A count card can sit at the top right, from 960 px of page (narrower, it would cover the header). Stats widens the column to the page and drops the card. The
 * page puts this and a `ListGlobe` in one `relative` box. In a narrow window the column sits in the page's flow instead, the globe below
 * it, and the page scrolls (no count card there, as the 760 boards draw it).
 */

import { cn } from '@/lib/utils'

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
  return (
    <>
      <section
        aria-label={props.label}
        data-testid="list-column"
        className={cn(
          'glass-panel z-10 flex min-h-0 flex-col',
          props.narrow
            ? 'relative mx-4 mt-4'
            : cn(
                'absolute top-4 left-4 max-h-[calc(100%-2rem)] overflow-hidden',
                props.wide ? 'right-4' : 'w-[724px] max-w-[calc(100%-2rem)]'
              ),
          props.className
        )}
      >
        {props.header && <div className="shrink-0 px-4 pt-3">{props.header}</div>}
        <div
          data-testid="list-column-body"
          className={cn('px-4 pt-2 pb-3', !props.narrow && 'min-h-0 flex-1 overflow-y-auto')}
        >
          {props.children}
        </div>
      </section>
      {props.countCard && !props.wide && !props.narrow && (
        // Only where it clears the column (16 + 724 px, then the card): between the narrow layout and 960 px it would cover the header.
        <div
          data-testid="list-count-card"
          className="glass-panel absolute top-4 right-4 z-10 hidden px-4 py-2.5 @min-[60rem]:block"
        >
          {props.countCard}
        </div>
      )}
    </>
  )
}
