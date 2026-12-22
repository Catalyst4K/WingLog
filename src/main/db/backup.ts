/**
 * DB backup-on-launch (PLAN.md §M7) — a local safety net against a bad migration or a
 * corrupted database, not a substitute for cloud sync or a real backup strategy. Runs once
 * per launch, before migrateDb() applies whatever new migrations shipped in this version,
 * so "the last thing written before the schema changed" is always recoverable by hand.
 *
 * Snapshots via `VACUUM INTO`: the DB runs in WAL mode (client.ts), so a plain file copy
 * of winglog.db alone can miss committed transactions still sitting in winglog.db-wal.
 * Opening the live database and vacuuming into the backup path replays the WAL first,
 * producing one consistent file.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'

const BACKUP_FILENAME_PREFIX = 'winglog-'
const BACKUP_FILENAME_SUFFIX = '.db'
const DEFAULT_KEEP = 5
const UPGRADE_FILENAME_PREFIX = 'before-upgrade-'
/** Copies kept from before an update changed the database's shape. More than one, so an update that keeps failing cannot use up the room. */
const UPGRADE_KEEP = 3
const FIRST_SYNC_FILENAME_PREFIX = 'before-first-sync-'
/** One is made at every pairing, each the size of the database, so only the newest are kept. */
const FIRST_SYNC_KEEP = 3

/**
 * Writes a timestamped snapshot of `dbPath` into `backupsDir`, then prunes older snapshots
 * beyond `keep`. A no-op if `dbPath` doesn't exist yet — a fresh install has nothing to
 * back up on its first launch.
 *
 * @param dbPath The live database.
 * @param backupsDir Where snapshots go.
 * @param keep How many snapshots to keep.
 */
export function backupDatabaseOnLaunch(dbPath: string, backupsDir: string, keep = DEFAULT_KEEP): void {
  snapshot(dbPath, backupsDir, BACKUP_FILENAME_PREFIX, keep)
}

/**
 * The launch's snapshot when this version is about to change the database's shape. It is kept apart from the everyday ones, so a few more
 * launches don't push out the last copy the version before can read.
 *
 * @param dbPath The live database.
 * @param backupsDir Where snapshots go.
 */
export function backupBeforeUpgrade(dbPath: string, backupsDir: string): void {
  snapshot(dbPath, backupsDir, UPGRADE_FILENAME_PREFIX, UPGRADE_KEEP)
}

/**
 * @param dbPath The live database; nothing happens when there is none.
 * @param backupsDir Where snapshots go.
 * @param prefix What the snapshot's name starts with.
 * @param keep How many of that name to keep.
 */
function snapshot(dbPath: string, backupsDir: string, prefix: string, keep: number): void {
  if (!existsSync(dbPath)) return

  mkdirSync(backupsDir, { recursive: true })
  // Colons aren't valid in a Windows filename, so toISOString()'s punctuation is stripped
  // rather than replaced — including dashes, which matters here: a filename that mixes
  // digits and dashes no longer lexically sorts the same as it chronologically orders
  // ('-' sorts before '0' in ASCII), which is what pruneOldBackups relies on below.
  const timestamp = new Date().toISOString().replace(/[-:.]/g, '')
  vacuumInto(dbPath, join(backupsDir, `${prefix}${timestamp}${BACKUP_FILENAME_SUFFIX}`))
  pruneOldBackups(backupsDir, prefix, keep)
}

/**
 * Writes a copy of the database under another name and renames it when it is whole: a copy cut short (a full disk) must not be left looking
 * like a backup, where it would push a good one out.
 *
 * @param dbPath The live database.
 * @param target The finished copy's path.
 */
function vacuumInto(dbPath: string, target: string): void {
  const unfinished = `${target}.part`
  removeUnfinished(dirname(target))
  // Opened read-write, not readonly, so any content still sitting in the WAL is replayed
  // before the snapshot is taken rather than relying on VACUUM INTO's read-only WAL support.
  const sqlite = new Database(dbPath)
  try {
    // Bound rather than interpolated: userData paths can legitimately contain a quote, and
    // VACUUM INTO takes an expression, so a parameter is valid here.
    sqlite.prepare('VACUUM INTO ?').run(unfinished)
    renameSync(unfinished, target)
  } catch (error) {
    for (const leftover of [unfinished, `${unfinished}-journal`]) rmSync(leftover, { force: true })
    throw error
  } finally {
    sqlite.close()
  }
}

/**
 * Deletes what a copy cut off by a crash or a power cut left behind: only one WingLog runs at a time, and a copy blocks until done.
 *
 * @param backupsDir Where snapshots go.
 */
function removeUnfinished(backupsDir: string): void {
  for (const name of readdirSync(backupsDir)) {
    if (!name.endsWith('.part') && !name.endsWith('.part-journal')) continue
    try {
      rmSync(join(backupsDir, name), { force: true })
    } catch {
      // Left for another time: the copy about to be made matters more.
    }
  }
}

/**
 * Deletes all but the newest `keep` snapshots of one kind.
 *
 * @param backupsDir Where snapshots go.
 * @param prefix What the kind's names start with.
 * @param keep How many of the newest to keep.
 */
function pruneOldBackups(backupsDir: string, prefix: string, keep: number): void {
  const backups = readdirSync(backupsDir)
    .filter((name) => name.startsWith(prefix) && name.endsWith(BACKUP_FILENAME_SUFFIX))
    .sort()
  const toDelete = backups.slice(0, Math.max(0, backups.length - keep))
  for (const name of toDelete) {
    try {
      unlinkSync(join(backupsDir, name))
    } catch {
      // Held open or not ours to delete: the new copy is made, so this is not a failed backup. Left for another time.
    }
  }
}

/**
 * Snapshots the database before an account's first sync from this device. Kept apart from the
 * launch backups, under a name of its own, so ordinary launches can't push it out; the newest three are kept.
 *
 * @param dbPath The live database.
 * @param backupsDir Where snapshots go.
 * @returns The snapshot's path, or null when there is no database file to back up.
 */
export function backupBeforeFirstSync(dbPath: string, backupsDir: string): string | null {
  if (!existsSync(dbPath)) return null
  mkdirSync(backupsDir, { recursive: true })
  const timestamp = new Date().toISOString().replace(/[-:.]/g, '')
  const target = join(backupsDir, `${FIRST_SYNC_FILENAME_PREFIX}${timestamp}${BACKUP_FILENAME_SUFFIX}`)
  vacuumInto(dbPath, target)
  pruneOldBackups(backupsDir, FIRST_SYNC_FILENAME_PREFIX, FIRST_SYNC_KEEP)
  return target
}
