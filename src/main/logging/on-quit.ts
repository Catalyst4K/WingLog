/** Shutdown steps that each run even when an earlier one fails (coding-standards.md §6). */

import { logger } from './logger'
import { runLogged } from './run-logged'

/** The part of Electron's `app` that `onQuit` needs. */
export interface QuitEmitter {
  on(event: 'before-quit', listener: () => void): unknown
  on(event: 'will-quit', listener: () => void): unknown
}

/**
 * The part of Electron's `autoUpdater` that `onQuitRequested` needs. An update's restart closes the windows before `before-quit`, and
 * says so with this event instead.
 */
export interface UpdateQuitEmitter {
  on(event: 'before-quit-for-update', listener: () => void): unknown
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
  // eslint-disable-next-line no-restricted-syntax -- one of the two places a quit listener is registered
  app.on('will-quit', () => runQuitStep(name, step))
}

/**
 * Registers one step to run as soon as a quit is asked for, before any window closes: `before-quit`, or `before-quit-for-update` for an
 * update's restart. Only for a step that must happen before the windows close, such as telling the window keeper a quit is coming, so
 * its window may close instead of hiding. The quit can still be cancelled at the close question, so such a step must be undoable and
 * safe to run again (one update can ask more than once); anything that stops a service belongs in `onQuit`. Same try/catch as `onQuit`.
 *
 * @param app Electron's `app`.
 * @param updater Electron's `autoUpdater`.
 * @param name What the step is, for the log.
 * @param step The work. May return a promise nobody waits for.
 */
export function onQuitRequested(
  app: QuitEmitter,
  updater: UpdateQuitEmitter,
  name: string,
  step: () => unknown
): void {
  const run = (): void => runQuitStep(name, step)
  // eslint-disable-next-line no-restricted-syntax -- one of the two places a quit listener is registered
  app.on('before-quit', run)
  updater.on('before-quit-for-update', run)
}

/**
 * Runs one quit step, logging a failure by name instead of throwing.
 *
 * @param name What the step is.
 * @param step The work.
 */
function runQuitStep(name: string, step: () => unknown): void {
  try {
    const result = step()
    if (result instanceof Promise) runLogged(`quit: ${name}`, result)
  } catch (error) {
    logger.warn(`[quit: ${name}] failed: ${String(error)}`)
  }
}
