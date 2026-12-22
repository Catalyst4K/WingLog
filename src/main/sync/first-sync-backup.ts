/**
 * A snapshot of the database before it first syncs with another computer, as the first sync with a cloud account takes one: the other
 * computer's rows can replace or delete rows here, and this is the way back.
 */

import { dirname, join } from 'node:path'
import { backupBeforeFirstSync } from '../db/backup'
import type { WingLogDb } from '../db/client'
import { deleteSetting, getSetting, setSetting } from '../db/settings-repo'

/**
 * @param peer The other computer, as sync names it.
 * @returns The setting that says the snapshot before syncing with it has been taken.
 */
function keyFor(peer: string): string {
  return `beforeFirstSync:${peer}`
}

/**
 * Takes the snapshot, once for each peer. If it cannot be written it throws, and the caller must not sync.
 *
 * @param db The database.
 * @param dbPath The database file's path; the snapshot goes in `backups` beside it.
 * @param peer The other computer.
 */
export function snapshotBeforeFirstPeerSync(db: WingLogDb, dbPath: string, peer: string): void {
  if (getSetting(db, keyFor(peer)) !== undefined) return
  const backup = backupBeforeFirstSync(dbPath, join(dirname(dbPath), 'backups'))
  setSetting(db, keyFor(peer), backup ?? 'no database file')
}

/**
 * Forgets that the snapshot was taken, so the next first sync with that peer takes a new one.
 *
 * @param db The database.
 * @param peer The other computer.
 */
export function forgetPeerSnapshot(db: WingLogDb, peer: string): void {
  deleteSetting(db, keyFor(peer))
}
