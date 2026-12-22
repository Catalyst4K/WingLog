/** The error for a database update that could not be applied, said in the person's own language. */
import { createDb, type WingLogDbHandle } from './db/client'
import { getAppLanguage } from './db/settings-repo'
import { setMainLanguage, t } from './i18n'
import { logger } from './logging/logger'
import { rootReason, UpgradeFailedError } from './startup-error'

/**
 * Sets the language of a message shown before startup has set it, from the database, which still opens.
 *
 * @param dbPath The database file.
 * @param systemLocale The operating system's language, for a "same as the system" setting.
 */
export function useSavedLanguage(dbPath: string, systemLocale: string): void {
  let handle: WingLogDbHandle | undefined
  try {
    handle = createDb(dbPath)
    setMainLanguage(getAppLanguage(handle.db), systemLocale)
  } catch (error) {
    logger.warn('Could not read the language for the error message:', error)
  } finally {
    // A read that fails must not leave the file open: Windows then refuses to delete or replace it.
    handle?.sqlite.close()
  }
}

/**
 * The migrator undoes the whole update, so the logbook is as it was; the person is told that, where the copies are and why it failed.
 *
 * @param failure Where things are.
 * @param failure.dbPath The database file.
 * @param failure.backupsDir Where the copies are.
 * @param failure.systemLocale The operating system's language, for a "same as the system" setting.
 * @param failure.backedUp Whether this launch made its copy; without one, the message does not point to the copies.
 * @param cause What the migrator threw.
 * @returns The error to stop the launch with.
 */
export function upgradeFailure(
  {
    dbPath,
    backupsDir,
    systemLocale,
    backedUp
  }: { dbPath: string; backupsDir: string; systemLocale: string; backedUp: boolean },
  cause: unknown
): UpgradeFailedError {
  useSavedLanguage(dbPath, systemLocale)
  const key = backedUp ? 'errors.upgradeFailed' : 'errors.upgradeFailedNoCopy'
  const message = t(key, { folder: backupsDir, reason: rootReason(cause) })
  return new UpgradeFailedError(message, { cause })
}
