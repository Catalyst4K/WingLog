/**
 * The list's side of the turning globe (docs glass-lists.md, decision 5): rows tell it where the pointer or keyboard focus is, and once a
 * row has been rested on for 150 ms it gives the globe the place to turn to. Leaving the list changes nothing: the globe stays on the last
 * row rested on, and that row stays marked (`pinnedKey`). The timing is `globe-turn.ts`'s; this only keeps the timer.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LonLat } from './globe-geometry'
import { createRestTracker, REST_MS } from './globe-turn'

/** What a row spreads on its element so the globe follows it. */
export interface RowFocusHandlers {
  onPointerEnter: () => void
  onPointerLeave: () => void
  onFocus: () => void
  onBlur: () => void
  onShowOnGlobe?: () => void
}

/**
 * @returns The globe's `turnTo`, the row the globe is on, and a function that gives a row its handlers.
 */
export function useListFocus(): {
  /** For `ListGlobe`'s `turnTo`: a new object for each turn. */
  turnTo: { key: string; centre: LonLat } | null
  /** The row the globe is on, to mark; null before any row has been rested on. */
  pinnedKey: string | null
  /** The handlers for a row: its key and the place the globe turns to for it. */
  rowHandlers: (key: string, centre: LonLat) => RowFocusHandlers
  /** For `ListGlobe`'s `onMovedByHand`: after a drag, a rest on the pinned row turns the globe back to it. */
  onGlobeMoved: () => void
} {
  const [turnTo, setTurnTo] = useState<{ key: string; centre: LonLat } | null>(null)
  const tracker = useMemo(() => createRestTracker<string>(REST_MS), [])
  const centres = useRef(new Map<string, LonLat>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }, [])
  useEffect(() => cancel, [cancel])

  const point = useCallback(
    (key: string, centre: LonLat) => {
      centres.current.set(key, centre)
      tracker.point(key, performance.now())
      cancel()
      timer.current = setTimeout(() => {
        timer.current = null
        const rested = tracker.settle(performance.now())
        const place = rested === null ? undefined : centres.current.get(rested)
        if (rested !== null && place) setTurnTo({ key: rested, centre: place })
      }, REST_MS)
    },
    [cancel, tracker]
  )
  const leave = useCallback(() => {
    tracker.leave()
    cancel()
  }, [cancel, tracker])

  const rowHandlers = useCallback(
    (key: string, centre: LonLat): RowFocusHandlers => ({
      onPointerEnter: () => point(key, centre),
      onPointerLeave: leave,
      onFocus: () => point(key, centre),
      onBlur: leave,
      onShowOnGlobe: () => {
        cancel()
        tracker.select(key)
        setTurnTo({ key, centre })
      }
    }),
    [point, leave, cancel, tracker]
  )
  const onGlobeMoved = useCallback(() => tracker.release(), [tracker])
  return { turnTo, pinnedKey: turnTo?.key ?? null, rowHandlers, onGlobeMoved }
}

/**
 * @param handlers The row's focus and explicit selection handlers.
 * @param reveal Moves focus to the globe in a stacked layout.
 * @returns The handlers with the explicit action also revealing the globe.
 */
export function withGlobeReveal(handlers: RowFocusHandlers, reveal?: () => void): RowFocusHandlers {
  if (!reveal) return handlers
  return {
    ...handlers,
    onShowOnGlobe: () => {
      handlers.onShowOnGlobe?.()
      reveal()
    }
  }
}
