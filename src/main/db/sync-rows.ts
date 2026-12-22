/**
 * The whole-row rule of sync (winglog-backend/docs/plans/cloud-sync.md): whether a pulled row replaces the local one. It holds for the rows
 * that are one document (flight invoices, GSX routines, airlines); aircraft, flights, landings and scheduled flights are merged field by field
 * (merge-upsert.ts). Also
 * the checks on a time that came from outside. Which rows a push sends is not decided here: the change counter does (sync_change,
 * winglog-backend docs/plans/sync-cursors.md).
 */

/** A row of a synced table: its sync identity, and when it last changed. */
export interface SyncedRow {
  uuid: string | null
  updatedAt: string | null
}

/**
 * Whether a pulled row replaces the local row with the same uuid. Last write wins against a local
 * edit too, not just the server's copy: a local row changed at the same time or later is kept, as
 * winglog-backend's UserStore.push does. Without this, whichever device ran "Sync now" second
 * lost its own newer edit, silently.
 *
 * @param existing The local row with that uuid, if any.
 * @param incomingUpdatedAt The pulled row's updatedAt.
 * @returns True to apply the pulled row.
 */
export function shouldApplyPulledRow(existing: SyncedRow | undefined, incomingUpdatedAt: unknown): boolean {
  if (!existing || existing.updatedAt === null || typeof incomingUpdatedAt !== 'string') return true
  // A local time still in SQLite's form (a space where the ISO one has a T) would sort before every ISO time on its date: compare it as the ISO time it means.
  return isoSendTime(existing.updatedAt) < incomingUpdatedAt
}

/** A row taken whole, as far as choosing between two copies of it goes. */
export interface WholeRow {
  updatedAt: string | null
  deletedAt?: string | null
  /** Its fields as one text, written the same way by every version: what settles two copies changed at the same time. */
  content: string
}

/**
 * What to do with an incoming whole row: keep what is here, take theirs as it is, or, for two different copies with the same time, take theirs
 * or keep this one and stamp it later than both.
 */
export type WholeRowChoice = 'keep' | 'take' | 'stampTheirs' | 'stampMine'

/**
 * The later copy wins. At the same time (two computers whose clocks are behind a row give it the same next millisecond, stamp.ts) a deleted
 * copy beats one that isn't, and otherwise the content that sorts later wins. Whichever computer compares the two then stamps the winner later
 * than both, even when it is the other's: without that, a computer between two others can't pass the winner on, as the third holds the loser at
 * the same time and refuses it (sync-stamps.md, "Equal times").
 *
 * @param existing The row here, if there is one.
 * @param incoming The pulled row, its time checked.
 * @returns The choice.
 */
export function chooseWholeRow(
  existing: WholeRow | undefined,
  incoming: WholeRow & { updatedAt: string }
): WholeRowChoice {
  if (!existing || existing.updatedAt === null) return 'take'
  const mine = isoSendTime(existing.updatedAt)
  if (mine !== incoming.updatedAt) return mine < incoming.updatedAt ? 'take' : 'keep'
  const isMineDeleted = existing.deletedAt != null
  const isTheirsDeleted = incoming.deletedAt != null
  if (isMineDeleted !== isTheirsDeleted) return isTheirsDeleted ? 'stampTheirs' : 'stampMine'
  if (isMineDeleted || existing.content === incoming.content) return 'keep'
  return incoming.content > existing.content ? 'stampTheirs' : 'stampMine'
}

/** A UTC time as `toISOString` writes it, with 0 to 3 fractional digits (the shape the cloud accepts). */
const PEER_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/

/**
 * A row's time must be before this, the same limit as winglog-backend's. It keeps clear of year 9999, past which SQLite cannot add the
 * millisecond the next edit needs (stamp.ts).
 */
const MAX_ROW_TIME_MS = Date.UTC(9000, 0, 1)

/**
 * Checks the `updatedAt` of a row from another computer or the cloud, which is only text until it is checked (winglog-backend's
 * docs/plans/security-audit-v2.md, M2). Last write wins compares these as text, so a value that is not a real time in `toISOString`'s shape
 * can sort after every real one and make the row refuse every later edit. It is not compared with this computer's clock: an edit is stamped
 * later than the copy it replaces, so a row may rightly be well ahead (DevVault `Projects/WingLog/plans/sync-stamps.md`, D2).
 *
 * @param value The row's `updatedAt`.
 * @returns The time written as `toISOString` writes it, or null when it is not a real UTC time or is in year 9000 or later.
 */
export function checkedPeerTime(value: unknown): string | null {
  const time = realPeerTime(value)
  return time === null || time >= MAX_ROW_TIME_MS ? null : new Date(time).toISOString()
}

/**
 * @param value A row's `updatedAt`.
 * @returns It in milliseconds, or null when it is not a real UTC time in `toISOString`'s shape.
 */
function realPeerTime(value: unknown): number | null {
  if (typeof value !== 'string' || !PEER_TIME.test(value)) return null
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return null
  // A date that does not exist (31 February) is rolled forward by Date.parse instead of refused: the same day coming back is the check.
  return new Date(time).toISOString().slice(0, 10) === value.slice(0, 10) ? time : null
}

/** SQLite's own time form, as `current_timestamp` and `datetime('now')` write it: UTC, a space, no `T` and no `Z`. */
const SQLITE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

/**
 * A row's `updatedAt` as it goes out. Rows from before migration 0010 were stamped from `created_at`, which defaults to `current_timestamp`, and the
 * receivers (`checkedPeerTime`, the cloud) accept only `toISOString`'s shape, so such a time is sent as the same UTC time in that shape.
 *
 * @param value The stored `updatedAt`.
 * @returns The ISO time when `value` is a real time in SQLite's form; anything else unchanged.
 */
export function isoSendTime(value: string): string {
  if (!SQLITE_TIME.test(value)) return value
  const time = realPeerTime(`${value.replace(' ', 'T')}Z`)
  return time === null ? value : new Date(time).toISOString()
}
