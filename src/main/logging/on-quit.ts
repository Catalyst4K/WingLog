/** Shutdown steps that each run even when an earlier one fails (coding-standards.md §6). */

import { logger } from './logger'
import { runLogged } from './run-logged'

/** The part of Electron's `app` that `onQuit` needs. */
export interface QuitEmitter {
  on: (event: 'will-quit', listener: () => void) => unknown
}

/**
 * Registers one step to run when the app is quitting for certain. It listens to `will-quit`, which fires only once every window has
 * closed: a quit the pilot cancels at the close question (CloseGuard) never reaches it, so nothing is stopped by a quit that did not
 * happen. Every step therefore runs after the windows are destroyed. Electron calls every `will-quit` listener in a
 * single emit, so a listener that throws would stop the ones after it; this one catches the
 * failure (thrown, or a rejected promise it returns) and writes it to main.log by name instead.
 * Steps run in the order they were registered.
 *
 * @param app Electron's `app`.
 * @param name What the step is, for the log, e.g. "sim stop".
 * @param step The work. May return a promise nobody waits for.
 */
export function onQuit(app: QuitEmitter, name: string, step: () => unknown): void {
  // eslint-disable-next-line no-restricted-syntax -- the one place a 'will-quit' listener is registered
  app.on('will-quit', () => {
    try {
      const result = step()
      if (result instanceof Promise) runLogged(`quit: ${name}`, result)
    } catch (error) {
      logger.warn(`[quit: ${name}] failed: ${String(error)}`)
    }
  })
}
