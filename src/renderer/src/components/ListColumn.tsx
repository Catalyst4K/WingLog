/**
 * The glass column a list sits in, down the left from just below the header, over a globe (docs glass-lists.md, boards 03 and 12): 724 px
 * wide on the 1280 board, and the page's width less its margins when the window is narrower. A count card can sit at the top right. Stats
 * widens the column to the page and drops the card. The page puts this and a `ListGlobe` in one `relative` box.
 */

import { cn } from '@/lib/utils'

/**
 * @param props The list, the count card, whether the column fills the page, and the label for assistive technology.
 * @returns The element.
 */
export function ListColumn(props: {
  children: React.ReactNode
  /** The card at the top right: Fleet's aircraft and airports, the Logbook's flights, hours and nm. */
  countCard?: React.ReactNode
  /** True for the Stats tab: the column takes the page's width and the count card goes. */
  wide?: boolean
  label?: string
  className?: string
}): React.JSX.Element {
  return (
    <>
      <section
        aria-label={props.label}
        data-testid="list-column"
        className={cn(
          'glass-panel absolute top-4 bottom-4 left-4 z-10 flex min-h-0 flex-col overflow-hidden',
          props.wide ? 'right-4' : 'w-[724px] max-w-[calc(100%-2rem)]',
          props.className
        )}
      >
        {props.children}
      </section>
      {props.countCard && !props.wide && (
        <div data-testid="list-count-card" className="glass-panel absolute top-4 right-4 z-10 px-4 py-2.5">
          {props.countCard}
        </div>
      )}
    </>
  )
}
