/** The copy of the database taken at every start, and the question asked when an update is waiting and that copy cannot be made. */
import { existsSync } from 'node:fs'
import { dialog } from 'electron'
import { backupBeforeUpgrade, backupDatabaseOnLaunch } from './db/backup'
import { hasPendingMigrations } from './db/migrate'
import { t } from './i18n'
import { logger } from './logging/logger'
import { rootReason } from './startup-error'
import { useSavedLanguage } from './upgrade-failure'

/** The person chose to quit sooner than update a database with no copy of it: the launch stops, with nothing changed and no error to show. */
export class UpdateDeclinedError extends Error {}

/** Where the database and its copies are. */
export interface LaunchBackup {
  dbPath: string
  backupsDir: string
  migrationsFolder: string
  /** The operating system's language, for a "same as the system" setting. */
  systemLocale: string
}

/**
 * Takes this launch's copy. A failed everyday copy never stops the launch. A failed copy before an update asks first: the migrator undoes
 * an update that fails, but one that runs and does harm has nothing to go back to.
 *
 * @param where Where the database and its copies are.
 * @returns Whether a copy was made (or there was no database to copy).
 * @throws UpdateDeclinedError when the person chooses to quit.
 */
export function backUpAtLaunch(where: LaunchBackup): boolean {
  const { dbPath, backupsDir, migrationsFolder } = where
  let isUpgrade = false
  try {
    // The copy from before an update is kept apart, so later launches don't prune it away.
    isUpgrade = existsSync(dbPath) && hasPendingMigrations(dbPath, migrationsFolder)
    const takeBackup = isUpgrade ? backupBeforeUpgrade : backupDatabaseOnLaunch
    takeBackup(dbPath, backupsDir)
    return true
  } catch (error) {
    logger.error('DB backup-on-launch failed:', error)
    if (isUpgrade && !updateAnyway(where, error)) throw new UpdateDeclinedError()
    return false
  }
}

/**
 * @param where Where the database is.
 * @param cause Why the copy failed.
 * @returns Whether to update without it. Closing the box means no.
 */
function updateAnyway(where: LaunchBackup, cause: unknown): boolean {
  useSavedLanguage(where.dbPath, where.systemLocale)
  const choice = dialog.showMessageBoxSync({
    type: 'warning',
    title: t('updateWithoutBackup.title'),
    message: t('updateWithoutBackup.message'),
    detail: t('updateWithoutBackup.detail', { reason: rootReason(cause) }),
    buttons: [t('updateWithoutBackup.quit'), t('updateWithoutBackup.update')],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  return choice === 1
}
