/**
 * A lookup the sim PC turns down (winglog-backend's docs/plans/pre-release-cleanup.md, step 3): it answers `refused: true` with one of these
 * reasons beside `error`, and the twin gives up at once and says why, instead of asking again as it does after a failure. Only these cases are
 * refusals: a flight that is not there, one that has already started, another flight being tracked or planned, a flight that is not the tracked one, a free flight's aircraft that is missing or retired, the sim not connected, and
 * arguments that fail their checks (asking again with them never helps). Anything else that goes wrong is a failure.
 */

/** Why the sim PC refused a lookup. */
export const REFUSAL_REASONS = [
  'no-flight',
  'not-planned',
  'other-flight-tracking',
  'not-tracked',
  'invalid',
  'flight-planned',
  'no-aircraft',
  'sim-not-connected'
] as const

export type RefusalReason = (typeof REFUSAL_REASONS)[number]

/**
 * @param value A reason as it came over the link, where it is not trusted.
 * @returns True when it is one of the reasons this build knows.
 */
export function isRefusalReason(value: unknown): value is RefusalReason {
  return typeof value === 'string' && (REFUSAL_REASONS as readonly string[]).includes(value)
}

/** Thrown by a lookup that turns a request down; the server answers it as a refusal. */
export class LookupRefusal extends Error {
  /**
   * @param reason Why.
   * @param message What the sim PC's log says; the reason when left out.
   */
  constructor(
    readonly reason: RefusalReason,
    message?: string
  ) {
    super(message ?? reason)
    this.name = 'LookupRefusal'
  }
}
