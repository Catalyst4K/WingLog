/**
 * Builds and starts the update check, with the in-app download and install where this build can do it, and sends its status to the
 * window. update-check.ts and update-install.ts hold the behaviour; this is only what joins them to Electron.
 */

import { app, type BrowserWindow } from 'electron'
import { IpcChannels } from '@shared/ipc'
import type { WingLogDb } from '../db/client'
import { getSkippedUpdateVersion, getUpdateSettings, setSkippedUpdateVersion } from '../db/settings-repo'
import { logger } from '../logging/logger'
import { currentPlatform } from '../platform/platform'
import { UpdateService } from './update-check'
import { canInstallInApp, UpdateInstaller } from './update-install'
import { createUpdaterEngine } from './updater-engine'

/**
 * The update check (winglog-backend's docs/plans/update-check.md, Part A; agreed):
 * asks GitHub for the latest published release, on by default, switchable off in Settings →
 * About. The endpoint can only be overridden in an unpackaged build, for the Playwright
 * acceptance test's fake release server.
 *
 * @param db The database, for the settings and the skipped version.
 * @param window The window its status goes to.
 * @param isFlightActive Whether a flight is in progress (loaded with Fly or tracked: the CloseGuard test): an update never installs then.
 *   On Windows the installer starts before the quit, so a cancelled close question could not undo it.
 * @returns The started service.
 */
export function startUpdates(
  db: WingLogDb,
  window: BrowserWindow,
  isFlightActive: () => boolean
): UpdateService {
  const platform = currentPlatform()
  const canInstall = canInstallInApp({
    isPackaged: app.isPackaged,
    isDevBuild: __WINGLOG_DEV_BUILD__,
    platform
  })
  const updateService = new UpdateService({
    installer: new UpdateInstaller({
      engine: canInstall ? createUpdaterEngine() : null,
      isFlightActive,
      needsApplicationsFolder: platform === 'darwin',
      log: (message) => logger.warn(`[updates] ${message}`)
    }),
    currentVersion: app.getVersion(),
    isEnabled: () => getUpdateSettings(db).checkEnabled,
    getSkippedVersion: () => getSkippedUpdateVersion(db),
    setSkippedVersion: (version) => setSkippedUpdateVersion(db, version),
    url: !app.isPackaged && process.env.WINGLOG_UPDATE_URL ? process.env.WINGLOG_UPDATE_URL : undefined
  })
  updateService.on('status', (status) => {
    if (!window.isDestroyed()) window.webContents.send(IpcChannels.updatesStatus, status)
  })
  updateService.start()
  return updateService
}
