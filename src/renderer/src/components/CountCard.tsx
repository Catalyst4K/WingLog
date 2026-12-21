/**
 * A list page's count card, at the top right over the globe (docs glass-lists.md, boards 03 and 12): each figure large in the display
 * face (20 px, to read from a second monitor) with its word beside it. Fleet's sit in a row; the Logbook's stack, right-aligned.
 */

import { cn } from '@/lib/utils'

/**
 * @param props The figures, each with its word, and whether they stack.
 * @returns The element.
 */
export function CountCard(props: {
  items: readonly { value: string; label: string }[]
  stacked?: boolean
}): React.JSX.Element {
  return (
    <p className={cn('m-0 flex', props.stacked ? 'flex-col items-end' : 'flex-wrap items-baseline gap-x-4')}>
      {props.items.map((item) => (
        <span key={item.label} className="whitespace-nowrap">
          <span className="font-display text-xl leading-tight font-bold tracking-[-0.01em] tabular-nums">
            {item.value}
          </span>{' '}
          <span className="text-[13px] text-muted-foreground">{item.label}</span>
        </span>
      ))}
    </p>
  )
}
