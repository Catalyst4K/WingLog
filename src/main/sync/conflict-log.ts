/**
 * sync-conflicts.log, next to the database: what a sync left out, and why.
 */
import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { logger } from '../logging/logger'

export const MAX_CONFLICT_LOG_BYTES = 1024 * 1024
const MAX_LOGGED_VALUE_CHARS = 300

function conflictLogPath(dbPath: string): string {
  return join(dirname(dbPath), 'sync-conflicts.log')
}

/**
 * Starts the log again past its size. A file another program holds open stays as it is, and is written to as before.
 *
 * @param path The log file.
 */
function rotateConflictLog(path: string): void {
  try {
    if (existsSync(path) && statSync(path).size > MAX_CONFLICT_LOG_BYTES) renameSync(path, `${path}.1`)
  } catch (error) {
    logger.warn('[sync] could not start sync-conflicts.log again:', error)
  }
}

/**
 * Appends one line to sync-conflicts.log, next to the database: a row that lost, was refused, or could not be applied or sent.
 *
 * @param dbPath The database file's path.
 * @param event What happened, as fields.
 */
export function logSyncEvent(dbPath: string, event: Record<string, unknown>): void {
  const path = conflictLogPath(dbPath)
  // A peer can cause these lines, so the file has a size at which it starts again, keeping one older file, and a value in it a length.
  rotateConflictLog(path)
  const short = (_key: string, value: unknown): unknown =>
    typeof value === 'string' ? value.slice(0, MAX_LOGGED_VALUE_CHARS) : value
  appendFileSync(path, JSON.stringify({ loggedAt: new Date().toISOString(), ...event }, short) + '\n')
}
