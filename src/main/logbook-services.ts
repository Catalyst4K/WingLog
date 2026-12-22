/**
 * Starts what the Logbook and Home are answered by, and the keeping of landing scores (winglog-backend's docs/plans/landing-score-on-row.md).
 * Only the sim PC works scores out, since it has the sim's runways; a client shows what the sim PC kept.
 */

import type { IpcMain } from 'electron'
import type { WingLogDb } from './db/client'
import { landingRescorer } from './db/landing-score-store'
import { registerHomeHandlers } from './ipc/home-handlers'
import { registerLogbookHandlers, type LogbookHandlerDeps } from './ipc/logbook-handlers'
import { dataChangedNotifier, type NotifiedWindow } from './window/data-changed'

export interface LogbookServicesOptions {
  db: WingLogDb
  /** The window file dialogs open over, and which is told when a score changes. */
  window: LogbookHandlerDeps['window'] & NotifiedWindow
  isSimPc: boolean
  /** Pushes a change to the cloud copy, when signed in. */
  scheduleBackgroundSync: () => void
  /** The live track of a flight another computer is tracking. */
  liveTrack: LogbookHandlerDeps['liveTrack']
}

export interface LogbookServices {
  /** Works out again any landing score that no longer matches. Does nothing on a client. */
  rescoreLandings: () => void
  /** For when a twin's push has landed: it can bring what a score is made from (an aircraft's type, a flight's aircraft). */
  onTwinChange: () => void
}

/**
 * Registers the handlers and runs the first scoring pass, here, before the window can read: landings never scored (every one from before
 * scores were kept) or scored by an older version.
 *
 * @param ipcMain Electron's ipcMain.
 * @param options What the handlers and the scoring need.
 * @returns The scoring pass, and what to do when a twin's push has landed.
 */
export function startLogbookServices(ipcMain: IpcMain, options: LogbookServicesOptions): LogbookServices {
  const { db, window, isSimPc, scheduleBackgroundSync, liveTrack } = options
  registerLogbookHandlers(ipcMain, { db, window, scheduleBackgroundSync, liveTrack })
  registerHomeHandlers(ipcMain, { db })
  const tellWindow = dataChangedNotifier(window)
  const rescoreLandings = landingRescorer(db, {
    isSimPc,
    onScored: () => {
      scheduleBackgroundSync()
      tellWindow()
    }
  })
  rescoreLandings()
  return {
    rescoreLandings,
    onTwinChange: () => {
      rescoreLandings()
      tellWindow()
    }
  }
}
