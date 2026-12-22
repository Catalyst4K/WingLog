/**
 * Brings a database up to the current schema with Drizzle's migrator, with foreign keys switched off
 * while it runs so a migration that recreates a table can drop the old one.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import Database from 'better-sqlite3'
import { createDb } from './client'

// migrationsFolder defaults to a cwd-relative path — correct for scripts/db-migrate.ts
// and tests, which always run from the project root. The real app can't rely on cwd (a
// packaged app's cwd depends on how it was launched, not on where its files live), so
// src/main/index.ts passes an absolute path derived from app.getAppPath() instead.
/**
 * Applies every pending migration.
 *
 * @param dbPath The database file.
 * @param migrationsFolder Where the migrations are; the project's `drizzle/` by default.
 */
export function migrateDb(dbPath: string, migrationsFolder = 'drizzle'): void {
  const { sqlite, db } = createDb(dbPath)
  // drizzle-orm's own migrator (sqlite-core/dialect.js) runs every pending migration's SQL
  // inside one `BEGIN`/`COMMIT` it opens itself — so a migration file's own `PRAGMA
  // foreign_keys=OFF` (needed by any migration that recreates a table, e.g. 0024's
  // flight.aircraft_id -> nullable) is a documented no-op: SQLite ignores that pragma while
  // a transaction is already open. createDb() above always leaves foreign_keys ON for
  // normal app use, so it has to be turned off out here, before migrate() ever opens its
  // transaction, for a table-recreating migration's DROP TABLE to succeed against a real
  // database with child rows (landing/track_point/flight_invoice, all FK'd to flight.id) —
  // confirmed for real: "WingLog failed to start" on a real installed
  // build, DrizzleError on `DROP TABLE 'flight';`. Restored to ON once migration is done, so
  // every ordinary query after this runs with enforcement as normal.
  sqlite.pragma('foreign_keys = OFF')
  try {
    migrate(db, { migrationsFolder })
  } finally {
    sqlite.pragma('foreign_keys = ON')
    // Closed whether or not the migration worked, so a failed upgrade does not hold the file.
    sqlite.close()
  }
}

/**
 * Whether `migrateDb` would change the database: it holds no migration as new as the newest one here. When that cannot be told (no
 * migrations table yet, an unreadable journal) the answer is yes, since the only cost of a wrong yes is an extra backup.
 *
 * @param dbPath The database file, which must exist.
 * @param migrationsFolder Where the migrations are.
 * @returns True when an update is waiting to be applied.
 */
export function hasPendingMigrations(dbPath: string, migrationsFolder = 'drizzle'): boolean {
  try {
    const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
      entries: { when: number }[]
    }
    const sqlite = new Database(dbPath, { fileMustExist: true })
    try {
      const applied = sqlite.prepare('SELECT max(created_at) AS at FROM __drizzle_migrations').get() as {
        at: number | null
      }
      return Number(applied.at) < Math.max(...journal.entries.map((entry) => entry.when))
    } finally {
      sqlite.close()
    }
  } catch {
    return true
  }
}
