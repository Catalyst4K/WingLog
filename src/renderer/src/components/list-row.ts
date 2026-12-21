/**
 * What a row of a list over the globe carries (docs glass-lists.md, boards 03, 12 and 22): the whole row opens what it lists, by a click
 * or by Enter once the keyboard is on it; pointing at it (or focusing it) only tints it and, after a rest, turns the globe; and the row
 * the globe was last turned to keeps a mark at its left edge (the pin).
 */

import type React from 'react'
import type { RowFocusHandlers } from '../globe/use-list-focus'

/**
 * The classes such a row adds to its own: the tint under the pointer, the keyboard's focus ring, and the pin's mark (an ink bar at its
 * left edge).
 */
export const LIST_ROW_CLASS =
  'cursor-pointer outline-none hover:bg-[var(--glass-solid)] focus-visible:bg-[var(--glass-solid)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[pinned=true]:shadow-[inset_3px_0_0_var(--foreground)]'

/**
 * The props that make an element a list row.
 *
 * @param options What opening the row does, its handlers from `useListFocus` (none when the globe has nowhere to turn for it), and
 *   whether it is the pinned row.
 * @param options.onOpen Opens what the row lists.
 * @param options.focus The row's handlers from `useListFocus`, or undefined.
 * @param options.pinned True for the row the globe was last turned to.
 * @returns The props to spread on the row.
 */
export function listRowProps(options: {
  onOpen: () => void
  focus: RowFocusHandlers | undefined
  pinned: boolean
}): Partial<RowFocusHandlers> & {
  tabIndex: number
  onClick: () => void
  onKeyDown: (event: React.KeyboardEvent) => void
  'data-pinned': boolean
  'data-turns-globe': boolean
} {
  return {
    onPointerEnter: options.focus?.onPointerEnter,
    onPointerLeave: options.focus?.onPointerLeave,
    onFocus: options.focus?.onFocus,
    onBlur: options.focus?.onBlur,
    tabIndex: 0,
    onClick: options.onOpen,
    onKeyDown: (event) => {
      // Only the row's own Enter: a button inside the row (a replacement's link) handles its own.
      if (event.key !== 'Enter' || event.target !== event.currentTarget) return
      event.preventDefault()
      options.onOpen()
    },
    'data-pinned': options.pinned,
    // Whether resting here turns the globe: false until the row's place on it is known.
    'data-turns-globe': options.focus !== undefined
  }
}
