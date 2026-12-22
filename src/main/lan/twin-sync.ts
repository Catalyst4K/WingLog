/**
 * The host's side of a twin's sync (winglog-backend's docs/plans/multi-device.md, Part 4, and sync-cursors.md): the lookups only a twin may
 * ask, built on the sync engine's own serialize-a-row and apply-a-row, so a row means the same here as it does in the cloud, with last write
 * wins, tombstones and every row validated before it is stored. What a twin is given is found by this database's change counter, never by
 * a time, and a twin's own pushes are left out of what it is given.
 */

import { LookupRefusal } from '@shared/lan-refusal'
import type { WingLogDb } from '../db/client'
import { SYNC_TABLES, type SyncRow, type SyncTable } from '../backend/sync-client'
import { getFlightIdByUuid, resolveFlightUuid } from '../db/flight-repo'
import { getSetting, setSetting } from '../db/settings-repo'
import {
  clearPeerOrigin,
  epochWouldChange,
  highestChangeSeq,
  listChangesAfter,
  servedEpoch
} from '../db/sync-change-repo'
import { countTrackPoints, listFlightUuidsWithTrack, listTrackPointRows } from '../db/track-point-repo'
import { applyPushedRows, MAX_PUSH_ROWS, MAX_ROW_DATA_BYTES, serializeChange } from '../sync/sync-engine'
import { localSyncVersion } from '../sync/sync-version'
import { readTwinSettings } from '../sync/twin-settings'
import { retryDeferredRows, TWIN_PEER_PREFIX } from '../sync/deferred-rows'
import { snapshotBeforeFirstPeerSync } from '../sync/first-sync-backup'
import { raiseCounterMark } from '../sync/counter-mark'

/** The most one page of changed rows carries, in bytes and rows: a whole table in one answer could be tens of megabytes. */
export const PULL_PAGE_BYTES = 3_000_000
export const PULL_PAGE_ROWS = 200
/** The most work one page takes to build, milliseconds: a page that has taken this long ends there and the twin asks for the next, so the host's window is never held for long. */
export const PULL_PAGE_BUDGET_MS = 40

/** One page of a table's changed rows, the counter to ask from next, whether there is a further page, and what tells a twin this database's counter went back. */
export interface PullPage {
  rows: SyncRow[]
  cursor: number
  more: boolean
  /** The highest change number this database has given, in any table: a twin that has seen past it starts again (audit M8). */
  head: number
  /** This database's sync epoch: a twin holding another starts again (review of M8). */
  epoch: string
}

/** What a twin knows of this database's counter, as it sent it with a pull. */
interface KnownByTwin {
  seen: number | null
  epoch: string | null
  /** The twin's own database epoch. */
  selfEpoch: string
}

/** Longest text taken for a uuid or a time. */
const MAX_KEY_CHARS = 64

/**
 * @param deviceId A twin's device id.
 * @returns What its pushes are marked with, so they are not sent back to it: the same text on the way in and the way out.
 */
export function twinOrigin(deviceId: number): string {
  return `${TWIN_PEER_PREFIX}${deviceId}`
}

/**
 * @param value A table name from a twin.
 * @returns The table.
 * @throws When it is not one of the synced tables.
 */
function tableArg(value: unknown): SyncTable {
  const table = SYNC_TABLES.find((name) => name === value)
  if (!table) throw new LookupRefusal('invalid', 'Unknown table')
  return table
}

/**
 * @param value A cursor from a twin: the `cursor` of the last page it was given.
 * @returns The counter, or null for "every row".
 * @throws When it is neither.
 */
function cursorArg(value: unknown): number | null {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new LookupRefusal('invalid', 'Invalid cursor')
  return value
}

/**
 * @param value An epoch a twin sent: its own, which it always sends, or the one it holds of this database, which is null before it has synced.
 * @param nullable Whether null is a valid answer (a twin that has never synced).
 * @returns The epoch, or null for none.
 * @throws When it is missing, or not a short text.
 */
function epochArg(value: unknown, nullable = false): string | null {
  if (value === null && nullable) return null
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_KEY_CHARS) {
    throw new LookupRefusal('invalid', 'Invalid counter')
  }
  return value
}

/**
 * @param value What a twin knows of this database's counter: `{ seen, epoch, selfEpoch }`. `seen` and `epoch` are null for a twin that has never
 *   synced; `selfEpoch` is the twin's own database epoch.
 * @returns It, checked.
 * @throws When it is not that shape.
 */
function knownArg(value: unknown): KnownByTwin {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  if (!record || record.seen === undefined) throw new LookupRefusal('invalid', 'Invalid counter')
  return {
    seen: cursorArg(record.seen),
    epoch: epochArg(record.epoch, true),
    selfEpoch: epochArg(record.selfEpoch) as string
  }
}

/**
 * Notes the epoch a twin says its own database has. When it is not the one noted last, the twin's database was restored (a restored database
 * gets a new epoch at launch), so the rows it made after its backup, which this database holds marked as coming from it and so never sends
 * back, are marked as made here: its next pull is given them. The first epoch noted for a twin is only kept: nothing is known to have gone
 * wrong, and sending a twin all its own rows again would cost for no reason.
 *
 * @param db The database.
 * @param deviceId The twin.
 * @param selfEpoch The epoch it sent.
 */
function noteTwinSelfEpoch(db: WingLogDb, deviceId: number, selfEpoch: string): void {
  const key = `twinSelfEpoch:${deviceId}`
  const noted = getSetting(db, key)
  if (noted === selfEpoch) return
  if (noted !== undefined) clearPeerOrigin(db, twinOrigin(deviceId))
  setSetting(db, key, selfEpoch)
}

/**
 * @param value The rows a twin pushed.
 * @returns The rows, each checked for its shape and size (what is in `data` is checked as each is applied).
 * @throws When there are too many, or one is malformed or too large.
 */
function rowsArg(value: unknown): SyncRow[] {
  if (!Array.isArray(value) || value.length > MAX_PUSH_ROWS)
    throw new LookupRefusal('invalid', 'Invalid rows')
  return value.map((row: unknown) => {
    const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : null
    if (
      !record ||
      typeof record.uuid !== 'string' ||
      typeof record.updatedAt !== 'string' ||
      typeof record.data !== 'string' ||
      record.uuid.length === 0 ||
      record.uuid.length > MAX_KEY_CHARS ||
      record.updatedAt.length > MAX_KEY_CHARS ||
      Buffer.byteLength(record.data) > MAX_ROW_DATA_BYTES
    ) {
      throw new LookupRefusal('invalid', 'Invalid row')
    }
    return { uuid: record.uuid, updatedAt: record.updatedAt, data: record.data }
  })
}

/**
 * One page of a table's changes after the twin's cursor, in the order they happened, leaving out what the twin itself sent. The cursor moves
 * past every change looked at, sent or not, so a twin's own rows (or a row that can't be sent yet) never hold up the ones behind them.
 *
 * @param db The database.
 * @param table The table.
 * @param cursor The `cursor` of the last page this twin was given for the table, or null for everything.
 * @param deviceId The asking twin.
 * @param known What the twin knows of this database's counter: a number it has seen past the head here, while it holds this database's epoch,
 *   means the counter went back, and the epoch is changed so every twin finds out.
 * @param mayRotateEpoch False when this twin has already changed the epoch in this run, so it cannot change it again.
 * @returns The page, the cursor to ask from next, whether there is more, this database's highest change number (`head`) and its epoch.
 */
export function pullChanges(
  db: WingLogDb,
  table: SyncTable,
  cursor: number | null,
  deviceId: number,
  known: Pick<KnownByTwin, 'seen' | 'epoch'> = { seen: null, epoch: null },
  mayRotateEpoch = true
): PullPage {
  const head = highestChangeSeq(db)
  const epoch = servedEpoch(db, Math.max(cursor ?? 0, known.seen ?? 0), known.epoch, mayRotateEpoch)
  const from = cursor ?? 0
  const found = listChangesAfter(db, table, from, PULL_PAGE_ROWS + 1)
  const looked = found.slice(0, PULL_PAGE_ROWS)
  const own = twinOrigin(deviceId)
  const rows: SyncRow[] = []
  let last = from
  let bytes = 0
  let more = found.length > PULL_PAGE_ROWS
  const started = performance.now()
  for (const change of looked) {
    if (rows.length > 0 && performance.now() - started > PULL_PAGE_BUDGET_MS) {
      more = true
      break
    }
    if (change.origin !== own) {
      const row = serializeChange(db, table, change.uuid)
      if (row) {
        const size = Buffer.byteLength(row.data) + row.uuid.length + row.updatedAt.length
        if (rows.length > 0 && bytes + size > PULL_PAGE_BYTES) {
          more = true
          break
        }
        rows.push(row)
        bytes += size
      }
    }
    last = change.seq
  }
  return { rows, cursor: last, more, head, epoch }
}

/** Track points in one answer: a point is about 200 bytes, so a page stays well under what a twin takes in one message. */
export const TRACK_PAGE_ROWS = 2000

/** One page of a flight's recorded track, and where the next begins (null at the end). */
export interface TrackPage {
  points: Record<string, unknown>[]
  next: number | null
}

/**
 * @param db The database.
 * @param uuid A flight's uuid.
 * @param offset How many points the twin already has.
 * @returns The next page of the flight's points, or an empty one for a flight this computer does not have.
 */
export function trackPointsPage(db: WingLogDb, uuid: string, offset: number): TrackPage {
  // The twin may know a flight both computers had already by its own uuid for it.
  const flightId = getFlightIdByUuid(db, resolveFlightUuid(db, uuid))
  if (flightId === undefined) return { points: [], next: null }
  const points = listTrackPointRows(db, flightId, offset, TRACK_PAGE_ROWS)
  const end = offset + points.length
  return { points, next: end < countTrackPoints(db, flightId) ? end : null }
}

/**
 * @param value A uuid from a twin.
 * @returns The uuid.
 * @throws When it is not a short text.
 */
function uuidArg(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_KEY_CHARS)
    throw new LookupRefusal('invalid', 'Invalid flight')
  return value
}

/**
 * @param value An offset from a twin.
 * @returns The offset.
 * @throws When it is not a whole number from zero.
 */
function offsetArg(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new LookupRefusal('invalid', 'Invalid offset')
  return value
}

/**
 * @param db The database.
 * @returns The lookups a twin may ask that don't need to know which twin it is: `sync.version`, `sync.trackedFlights` (which flights have a track) and `sync.trackPoints`, and `settings.atPairing` (the SimBrief username and units a twin takes when it pairs).
 */
export function twinSyncQueries(db: WingLogDb): Record<string, (...args: unknown[]) => unknown> {
  return {
    'sync.version': () => localSyncVersion(db),
    'settings.atPairing': () => readTwinSettings(db),
    'sync.trackedFlights': () => listFlightUuidsWithTrack(db),
    'sync.trackPoints': (uuid, offset) => trackPointsPage(db, uuidArg(uuid), offsetArg(offset))
  }
}

/**
 * @param db The database.
 * @param dbPath The database file's path, where conflicts are logged next to it.
 * @param onApplied Called when a push stored rows, so the window on this computer can read them (it did not make the change).
 * @returns The lookups a twin may ask that need its device id: `sync.pull` and `sync.push`.
 */
export function twinSyncDeviceQueries(
  db: WingLogDb,
  dbPath: string,
  onApplied: () => void = () => {}
): Record<string, (deviceId: number, ...args: unknown[]) => unknown> {
  /** The twins that have changed this database's epoch since the app started: each may do it once, however often it says it has seen past the counter. */
  const rotatedBy = new Set<number>()
  return {
    'sync.pull': (deviceId, table, cursor, known) => {
      const checkedTable = tableArg(table)
      const checkedKnown = knownArg(known)
      const checkedCursor = cursorArg(cursor)
      snapshotBeforeFirstPeerSync(db, dbPath, twinOrigin(deviceId))
      // Before the page is built, so the rows a restored twin lost are in it.
      noteTwinSelfEpoch(db, deviceId, checkedKnown.selfEpoch)
      // A twin that says it has seen past this counter changes the epoch, and every other twin starts again: once per twin and run is enough for a
      // restored database, and a twin that keeps saying it (a bug, or a lost cursor) must not keep every other twin starting again.
      const rotates = epochWouldChange(
        db,
        Math.max(checkedCursor ?? 0, checkedKnown.seen ?? 0),
        checkedKnown.epoch
      )
      const mayRotate = !rotates || !rotatedBy.has(deviceId)
      if (rotates && mayRotate) rotatedBy.add(deviceId)
      const page = pullChanges(db, checkedTable, checkedCursor, deviceId, checkedKnown, mayRotate)
      // The twin now knows this counter: a later restore of this database to before it must show (review of 2026-11-17).
      raiseCounterMark(db, dbPath)
      // A twin with nothing to push in a table still pulls it: at its last page, its rows kept for a time ahead of this computer's clock are tried too.
      if (!page.more) {
        if (retryDeferredRows(db, dbPath, twinOrigin(deviceId), checkedTable) > 0) onApplied()
      }
      return page
    },
    'sync.push': (deviceId, table, rows, selfEpoch) => {
      // Checked now, so a bad request is refused at once; the rows are then applied a few at a time.
      const checkedTable = tableArg(table)
      const checkedRows = rowsArg(rows)
      snapshotBeforeFirstPeerSync(db, dbPath, twinOrigin(deviceId))
      noteTwinSelfEpoch(db, deviceId, epochArg(selfEpoch) as string)
      // Rows this twin sent earlier that were kept for a time ahead of this computer's clock, which may have caught up now (step 23).
      if (retryDeferredRows(db, dbPath, twinOrigin(deviceId), checkedTable) > 0) onApplied()
      return applyPushedRows(db, checkedTable, checkedRows, dbPath, twinOrigin(deviceId)).then((result) => {
        if (result.upserted.length > 0) onApplied()
        // The counter after the push, so the twin knows what it has seen before it pulls again (review of M8).
        raiseCounterMark(db, dbPath)
        return { ...result, head: highestChangeSeq(db) }
      })
    }
  }
}
