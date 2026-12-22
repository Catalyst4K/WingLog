/**
 * The change stamp of a synced row (DevVault `Projects/WingLog/plans/sync-stamps.md`). Sync keeps the later of two copies, so an edit is
 * stamped later than the copy it replaces, whatever this computer's clock says: without that, a computer with a slow clock loses an edit
 * it made last. Every write of `updatedAt` to a row that exists goes through `nextStamp` (the lint rule in `eslint.config.mjs`). A new row
 * replaces nothing, so it takes the clock.
 */
import { sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'

/**
 * The later of now and one millisecond after the row's present time. It is SQL, so a statement that changes many rows gives each its own, and
 * an upsert's `set` reads the row it replaces. A row with no time, or one that isn't a time, takes now.
 *
 * @param column The `updatedAt` column of the table being written.
 * @param after Another time the stamp must be later than: another computer's copy that this one is to win over.
 * @returns The value to set.
 */
export function nextStamp(column: SQLiteColumn, after = ''): SQL<string> {
  const later = (time: SQLiteColumn | string): SQL =>
    sql`coalesce(strftime('%Y-%m-%dT%H:%M:%fZ', ${time}, '+0.001 seconds'), '')`
  return sql<string>`max(${new Date().toISOString()}, ${later(column)}, ${later(after)})`
}
