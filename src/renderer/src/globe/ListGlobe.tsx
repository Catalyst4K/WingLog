/**
 * The globe behind a list (docs glass-lists.md): `RouteGlobe`, turning to the row the pointer rests on. It adds nothing of its own to
 * the drawing, so Fleet, the Logbook and the Schedule all use it the same way: the list's rows spread `useListFocus`'s handlers, and
 * the page gives the globe `turnTo`. Unless the page says otherwise, it sits as the boards draw it: to the right behind the list's
 * column in a wide window, centred in its own box under the list in a narrow one.
 */

import type { ComponentProps } from 'react'
import { RouteGlobe } from './RouteGlobe'
import { listNarrowLayout, listWideLayout } from './list-layout'

/**
 * @param props What `RouteGlobe` takes, with `layout` optional; `narrow` picks the narrow window's layout when no `layout` is given.
 * @returns The element.
 */
export function ListGlobe(
  props: Omit<ComponentProps<typeof RouteGlobe>, 'layout'> & {
    layout?: ComponentProps<typeof RouteGlobe>['layout']
    narrow?: boolean
  }
): React.JSX.Element {
  const { narrow, layout, ...rest } = props
  return (
    <RouteGlobe
      {...rest}
      fitSelection
      layout={layout ?? (narrow ? listNarrowLayout : listWideLayout)}
      // In a narrow window the page scrolls past the globe: a plain wheel scrolls it, Ctrl with the wheel zooms (as on Home).
      zoomNeedsCtrl={rest.zoomNeedsCtrl ?? narrow}
    />
  )
}
