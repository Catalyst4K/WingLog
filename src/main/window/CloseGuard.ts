/**
 * Asks before the window closes while a flight is being tracked (winglog-backend's docs/plans/tray.md), so a click meant to minimise
 * does not end the recording. Closing with no flight in progress is not held back, and neither is Windows shutting down.
 */
import type { RunMode } from '@shared/run-mode'

/** The close event, which can be cancelled. */
export interface CloseEventLike {
  preventDefault(): void
}

/** What the guard needs from the main window. */
export interface GuardedWindow {
  close(): void
  on(event: 'close', listener: (event: CloseEventLike) => void): void
  on(event: 'session-end', listener: () => void): void
}

/** What the guard is built from. */
export interface CloseGuardDeps {
  window: GuardedWindow
  /** Whether a flight is in progress: planned and loaded with Fly, or being tracked. */
  isFlightInProgress: () => boolean
  /** Asks the pilot; true to close WingLog. */
  confirmClose: () => Promise<boolean>
  /** Where a failure to ask is logged. */
  onError: (error: unknown) => void
  /** Whether this close only hides the window (macOS, no quit asked for): nothing ends, so there is nothing to ask. */
  closeOnlyHides?: () => boolean
  /** Quits the app (`app.quit()`): how a confirmed close ends when the pilot asked to quit, not just to close the window. */
  quit: () => void
  /** Called when the pilot answers No to a quit that was asked for (Cmd+Q, an update, tray Quit): undo what the quit request set up. */
  onQuitCancelled?: () => void
}

/**
 * Whether there is a flight a close would stop. Never on a client: the flight in its database is the sim PC's, which goes on recording without
 * it, and a client is offered neither resume nor discard afterwards.
 *
 * @param runMode Whether this is the sim PC or a client.
 * @param hasFlight Whether the database holds a flight in progress.
 * @returns True when closing should ask first.
 */
export function flightHoldsClose(runMode: RunMode, hasFlight: () => boolean): boolean {
  return runMode !== 'client' && hasFlight()
}

/** Holds a close while a flight is in progress, until the pilot confirms. */
export class CloseGuard {
  private isConfirmed = false
  private isAsking = false
  private isQuitRequested = false

  constructor(private readonly deps: CloseGuardDeps) {}

  /**
   * Starts listening to the window.
   *
   * @returns The guard itself.
   */
  start(): this {
    this.deps.window.on('close', (event) => this.handleClose(event))
    // Windows is shutting down or logging off: a window that refuses to close would hold it up.
    this.deps.window.on('session-end', () => {
      this.isConfirmed = true
    })
    return this
  }

  /**
   * A quit was asked for (`before-quit`), so the windows are about to be closed by it. A Yes then quits the app instead of only closing the
   * window: on macOS closing the last window does not quit.
   */
  noteQuitRequested(): void {
    this.isQuitRequested = true
  }

  private handleClose(event: CloseEventLike): void {
    if (this.isConfirmed || this.deps.closeOnlyHides?.() || !this.deps.isFlightInProgress()) return
    event.preventDefault()
    if (this.isAsking) return
    this.isAsking = true
    this.deps
      .confirmClose()
      .then((close) => {
        if (!close) {
          this.cancelQuit()
          return
        }
        this.isConfirmed = true
        if (this.isQuitRequested) {
          this.isQuitRequested = false
          this.deps.quit()
        } else {
          this.deps.window.close()
        }
      })
      .catch((error: unknown) => {
        this.cancelQuit()
        this.deps.onError(error)
      })
      .finally(() => {
        this.isAsking = false
      })
  }

  private cancelQuit(): void {
    if (!this.isQuitRequested) return
    this.isQuitRequested = false
    this.deps.onQuitCancelled?.()
  }
}
