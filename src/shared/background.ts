/** What is under every page: the choices, and the check for a value that came from outside (a stored row, an IPC argument). */

import type { Background } from './types/settings'

/** What a computer shows until the Background setting is changed. */
export const DEFAULT_BACKGROUND: Background = 'timeOfDay'

/**
 * Narrows a value read from outside to a Background.
 *
 * @param value Anything.
 * @returns The value if it is one of the two choices, otherwise null.
 */
export function asBackground(value: unknown): Background | null {
  return value === 'timeOfDay' || value === 'plain' ? value : null
}
