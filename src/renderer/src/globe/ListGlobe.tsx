/**
 * The globe behind a list (docs glass-lists.md): `RouteGlobe`, turning to the row the pointer rests on. It adds nothing of its own to
 * the drawing, so Fleet, the Logbook and the Schedule all use it the same way: the list's rows spread `useListFocus`'s handlers, and
 * the page gives the globe `turnTo`.
 */

import type { ComponentProps } from 'react'
import { RouteGlobe } from './RouteGlobe'

/**
 * @param props What `RouteGlobe` takes; `turnTo` is from `useListFocus`.
 * @returns The element.
 */
export function ListGlobe(props: ComponentProps<typeof RouteGlobe>): React.JSX.Element {
  return <RouteGlobe {...props} />
}
