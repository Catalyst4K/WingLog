/**
 * The host's side of a twin's procedure choice (winglog-backend's docs/plans/twin-gaps.md, step 8, edges 1 and 2): the choice is named to the flight
 * it is for, by uuid, and the sim PC takes it only for the flight it shows (the tracked one, else the newest planned). It is a lookup, not a command,
 * so the twin gets an answer it can show in its own language, and it is twin-only.
 *
 * Edge 1: a choice sent just as the sim PC finishes a flight would land on whatever flight is shown next; now it is refused.
 * Edge 2: a choice made on the twin for a planned flight is sent here too, so the sim PC's whole-row write when tracking starts cannot lose it.
 */

import type { ProcedureSelection } from '@shared/ipc'
import { parseProcedureSelection } from '../live/commands'

/** What the sim PC answers: it took the choice, or why not. */
export type ProcedureChoiceReply = { taken: true } | { taken: false; reason: 'no-flight' | 'other-flight' }

/** Longest uuid taken from a twin. */
const MAX_UUID_CHARS = 64

/**
 * @param value A flight's uuid from a twin.
 * @returns The uuid.
 * @throws When it is not a short text.
 */
function uuidArg(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_UUID_CHARS) {
    throw new Error('Invalid flight')
  }
  return value
}

/**
 * @param deps What the sim PC shows and how it takes a choice.
 * @param deps.shownFlightUuid The uuid of the flight shown (tracked, else newest planned), or null when none is.
 * @param deps.choose Takes the choice for the flight shown (the store's `set`, answering the device with the route).
 * @returns The lookup table.
 */
export function twinProcedureQueries(deps: {
  shownFlightUuid: () => string | null
  choose: (chosen: ProcedureSelection) => void
}): Record<string, (...args: unknown[]) => unknown> {
  return {
    'track.chooseProcedures': (selection, flightUuid): ProcedureChoiceReply => {
      const chosen = parseProcedureSelection(selection)
      const uuid = uuidArg(flightUuid)
      const shown = deps.shownFlightUuid()
      if (shown === null) return { taken: false, reason: 'no-flight' }
      if (shown !== uuid) return { taken: false, reason: 'other-flight' }
      deps.choose(chosen)
      return { taken: true }
    }
  }
}
