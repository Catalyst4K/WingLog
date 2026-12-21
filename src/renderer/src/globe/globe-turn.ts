/**
 * How the list globe turns to the row you point at (docs glass-lists.md, decision 5, board 22), kept apart from drawing so it can be
 * tested without a canvas: the rest before a turn starts, the turn's progress, the redirect when another row is rested on mid-turn, and
 * the pin that keeps the last row rested on. Time is always given, never read, so a test chooses it.
 */

import { rotationFor, type GlobeRotation, type LonLat } from './globe-geometry'

/** How long the pointer rests on a row before the globe starts to turn, in milliseconds. */
export const REST_MS = 150

/** How long a turn takes, in milliseconds. */
export const TURN_MS = 450

/** How long the crossfade lasts for a person who has asked for reduced motion, in milliseconds. */
export const FADE_MS = 120

/**
 * Eases out: fast at first, slowing to rest.
 *
 * @param t Progress, from 0 to 1.
 * @returns The eased progress, from 0 to 1.
 */
export function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t))
  return 1 - (1 - clamped) ** 3
}

/**
 * A rotation part-way between two, the longitude going the short way round.
 *
 * @param from Where the turn starts.
 * @param to Where it ends.
 * @param progress How far, from 0 to 1.
 * @returns The rotation.
 */
export function blendRotation(from: GlobeRotation, to: GlobeRotation, progress: number): GlobeRotation {
  const shortWay = ((((to[0] - from[0]) % 360) + 540) % 360) - 180
  return [from[0] + shortWay * progress, from[1] + (to[1] - from[1]) * progress]
}

/** A turn under way. */
export interface Turn {
  from: GlobeRotation
  to: GlobeRotation
  startMs: number
}

/**
 * Starts a turn from wherever the globe is now: a redirect in the middle of a turn passes the globe's current rotation, so the turn bends
 * from there instead of jumping back.
 *
 * @param current The rotation the globe has now.
 * @param centre The place to turn to.
 * @param nowMs The time, in milliseconds.
 * @returns The turn.
 */
export function startTurn(current: GlobeRotation, centre: LonLat, nowMs: number): Turn {
  return { from: current, to: rotationFor(centre), startMs: nowMs }
}

/**
 * Where a turn has got to.
 *
 * @param turn The turn.
 * @param nowMs The time, in milliseconds.
 * @returns The rotation now, and whether the turn is over.
 */
export function turnAt(turn: Turn, nowMs: number): { rotation: GlobeRotation; done: boolean } {
  const progress = (nowMs - turn.startMs) / TURN_MS
  if (progress >= 1) return { rotation: turn.to, done: true }
  return { rotation: blendRotation(turn.from, turn.to, easeOutCubic(progress)), done: false }
}

/** Tells which row the globe should be on: the one the pointer has rested on, and the last one rested on after it leaves. */
export interface RestTracker<Key> {
  /** The pointer, or keyboard focus, is on a row. Moving to another row starts the rest again. */
  point: (key: Key, nowMs: number) => void
  /** The pointer left the list: the globe stays where it is, on the pin. */
  leave: () => void
  /** Called once the rest may be over. Gives the row to turn to the first time it has been rested on, and null otherwise. */
  settle: (nowMs: number) => Key | null
  /** The row the globe was last turned to, which the list keeps marked. Null before any row has been rested on. */
  pinned: () => Key | null
  /** An explicit selection pins immediately and clears the pending rest. */
  select: (key: Key) => void
  /** The pilot has moved the globe away from the pin: the pin stays marked, and a rest on it turns the globe back (L1). */
  release: () => void
}

/**
 * A tracker with nothing rested on yet.
 *
 * @param restMs How long a row must be rested on.
 * @returns The tracker.
 */
export function createRestTracker<Key>(restMs: number = REST_MS): RestTracker<Key> {
  let pointed: Key | null = null
  let since = 0
  let pin: Key | null = null
  // True while the globe still looks at the pin; a rest on the pin then has nothing to do.
  let onPin = false
  return {
    point: (key, nowMs) => {
      if (key === pointed) return
      pointed = key
      since = nowMs
    },
    leave: () => {
      pointed = null
    },
    settle: (nowMs) => {
      if (pointed === null || (pointed === pin && onPin) || nowMs - since < restMs) return null
      pin = pointed
      onPin = true
      return pin
    },
    pinned: () => pin,
    select: (key) => {
      pointed = null
      pin = key
      onPin = true
    },
    release: () => {
      onPin = false
    }
  }
}
