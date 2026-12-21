/**
 * Reading the change counter and keeping each peer's cursors (winglog-backend docs/plans/sync-cursors.md). A cursor is a counter kept by
 * the side that serves the rows, never a time:
 * - `pullCursor:<peer>:<table>` is the peer's own counter, as the peer reported it;
 * - `pushCursor:<peer>:<table>` is this database's `sync_change.seq`, up to which rows have been sent to that peer;
 * - `peerSeen:<peer>` and `peerEpoch:<peer>` are what is known of the peer's counter: the highest number it has shown, and its epoch, which
 *   together tell when that counter went back (review of M8).
 * The peer is `cloud`, or on a twin `host`, or on the sim PC `twin:<device id>`. `syncEpoch` is this database's own epoch, for the peers it serves.
 */

import { randomUUID } from 'node:crypto'
import { and, asc, eq, gt, like, or, sql } from 'drizzle-orm'
import type { WingLogDb } from './client'
import {
  aircraft,
  airline,
  scheduledFlight,
  appSetting,
  flight,
  flightInvoice,
  gsxRoutine,
  landing,
  syncChange
} from './schema'
import { getSetting, setSetting } from './settings-repo'

/** A counted change: which row, and where it came from (null: changed here). */
export interface Change {
  seq: number
  uuid: string
  origin: string | null
}

const pullKey = (peer: string, table: string): string => `pullCursor:${peer}:${table}`
const pushKey = (peer: string, table: string): string => `pushCursor:${peer}:${table}`

/**
 * @param value A stored cursor.
 * @returns The whole number it holds, or null when there is none or it is not one.
 */
function parseCursor(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

/**
 * Records that a row was applied from a peer, so it is not sent back to that peer. A change made here afterwards counts again with no origin
 * (the trigger replaces the entry).
 *
 * @param db The database.
 * @param table The synced table.
 * @param uuid The local uuid the row was written under (the one its alias points to, when it was merged into a row already here).
 * @param origin The peer it came from.
 */
export function markOrigin(db: WingLogDb, table: string, uuid: string, origin: string): void {
  db.update(syncChange)
    .set({ origin })
    .where(and(eq(syncChange.tableName, table), eq(syncChange.uuid, uuid)))
    .run()
}

/**
 * @param db The database.
 * @param table The synced table.
 * @param afterSeq Only changes numbered above this.
 * @param limit The most to return.
 * @returns The counted changes in the order they happened.
 */
export function listChangesAfter(db: WingLogDb, table: string, afterSeq: number, limit: number): Change[] {
  return db
    .select()
    .from(syncChange)
    .where(and(eq(syncChange.tableName, table), gt(syncChange.seq, afterSeq)))
    .orderBy(asc(syncChange.seq))
    .limit(limit)
    .all()
}

/**
 * @param db The database.
 * @returns The highest counter this database has ever given a change, in any table, or 0 when it has given none: what a peer can never have
 *   seen past unless this database's counter went back (it was made again, or restored from a backup). It is SQLite's own record for the
 *   AUTOINCREMENT key, not the highest entry left, so a row deleted outright (and its entry with it) does not lower it (review of M8).
 */
export function highestChangeSeq(db: WingLogDb): number {
  const row = db.get<{ seq: number } | undefined>(
    sql`SELECT seq FROM sqlite_sequence WHERE name = 'sync_change'`
  )
  return row?.seq ?? 0
}

/** The setting that holds this database's own sync epoch, which the peers it serves are given. */
const SERVED_EPOCH_KEY = 'syncEpoch'

/**
 * This database's sync epoch, as the sim PC gives it to its twins (the Worker keeps one for the cloud the same way): a random name for the
 * counter's present run of numbers. A peer keeps it with its cursors and starts again when it changes (review of M8). It is made when there
 * is none (a new database). It is made again when a peer has seen a number above the highest here while holding the present epoch, or none:
 * the counter went back (a backup restored), and every peer has to start again, not only the first to notice. A peer holding an older epoch
 * starts again anyway, so it changes nothing.
 *
 * @param db The database.
 * @param seen The highest counter the asking peer has seen from this database.
 * @param peerEpoch The epoch the asking peer holds, or null for none.
 * @param mayRotate False when this peer has already made the epoch change in this run: it is then given the present one whatever it says (a peer
 *   that keeps saying it has seen past the counter would otherwise change the epoch on every pull, and every other peer would start again each time).
 * @returns The epoch to give the peer.
 */
export function servedEpoch(db: WingLogDb, seen: number, peerEpoch: string | null, mayRotate = true): string {
  const stored = getSetting(db, SERVED_EPOCH_KEY)
  if (stored !== undefined && !(mayRotate && epochWouldChange(db, seen, peerEpoch))) return stored
  return startNewEpoch(db)
}

/**
 * @param db The database.
 * @param seen The highest counter the asking peer has seen from this database.
 * @param peerEpoch The epoch the asking peer holds, or null for none.
 * @returns True when serving this peer would change the epoch: it has seen past the counter while holding the present epoch, or none.
 */
export function epochWouldChange(db: WingLogDb, seen: number, peerEpoch: string | null): boolean {
  return seen > highestChangeSeq(db) && (peerEpoch === null || peerEpoch === getSetting(db, SERVED_EPOCH_KEY))
}

/**
 * Makes a new epoch for this database's counter: its present run of numbers is not the one any peer has seen. Done when a backup is restored
 * (the app's launch check, src/main/sync/counter-mark.ts) or a peer has seen past the counter.
 *
 * @param db The database.
 * @returns The new epoch.
 */
export function startNewEpoch(db: WingLogDb): string {
  const epoch = randomUUID()
  setSetting(db, SERVED_EPOCH_KEY, epoch)
  return epoch
}

/**
 * @param db The database.
 * @returns This database's own epoch, made when there is none. A twin sends it with every pull and push, so the sim PC can tell when the
 *   twin's database was restored: the launch check (src/main/sync/counter-mark.ts) gives a restored database a new one.
 */
export function ownEpoch(db: WingLogDb): string {
  return getSetting(db, SERVED_EPOCH_KEY) ?? startNewEpoch(db)
}

const epochKey = (peer: string): string => `peerEpoch:${peer}`
const seenKey = (peer: string): string => `peerSeen:${peer}`

/**
 * @param db The database.
 * @param peer The peer.
 * @returns What this database knows of the peer's counter: the highest number seen from it, and the epoch it gave (null for none yet).
 */
export function getKnownCounter(db: WingLogDb, peer: string): { seen: number | null; epoch: string | null } {
  return { seen: parseCursor(getSetting(db, seenKey(peer))), epoch: getSetting(db, epochKey(peer)) ?? null }
}

/**
 * Notes a number the peer has shown: a page's cursor or head, or a push's head. Only a higher one is kept.
 *
 * @param db The database.
 * @param peer The peer.
 * @param seq The number.
 */
export function noteSeenFromPeer(db: WingLogDb, peer: string, seq: number): void {
  const { seen } = getKnownCounter(db, peer)
  if (seen === null || seq > seen) setSetting(db, seenKey(peer), String(seq))
}

/**
 * @param db The database.
 * @param peer The peer.
 * @param epoch The epoch the peer gave.
 */
export function setPeerEpoch(db: WingLogDb, peer: string, epoch: string): void {
  setSetting(db, epochKey(peer), epoch)
}

/**
 * Forgets which rows came from a peer, so every row is sent to it again: after its counter went back it may not have them any more (a new
 * or restored sim PC database, an account made again), and last write wins makes a row it does have a no-op (review of M8).
 *
 * @param db The database.
 * @param peer The peer.
 */
export function clearPeerOrigin(db: WingLogDb, peer: string): void {
  db.update(syncChange).set({ origin: null }).where(eq(syncChange.origin, peer)).run()
}

/**
 * @param db The database.
 * @param peer The peer.
 * @param table The synced table.
 * @returns The peer's counter for the last page taken from it, or null for none yet (ask for everything).
 */
export function getPullCursor(db: WingLogDb, peer: string, table: string): number | null {
  return parseCursor(getSetting(db, pullKey(peer, table)))
}

/**
 * @param db The database.
 * @param peer The peer.
 * @param table The synced table.
 * @param cursor The `cursor` the peer gave with the last page.
 */
export function setPullCursor(db: WingLogDb, peer: string, table: string, cursor: number): void {
  setSetting(db, pullKey(peer, table), String(cursor))
}

/**
 * @param db The database.
 * @param peer The peer.
 * @param table The synced table.
 * @returns The `seq` up to which this database's changes have been sent to the peer; 0 for none yet.
 */
export function getPushCursor(db: WingLogDb, peer: string, table: string): number {
  return parseCursor(getSetting(db, pushKey(peer, table))) ?? 0
}

/**
 * @param db The database.
 * @param peer The peer.
 * @param table The synced table.
 * @param seq The last `seq` the peer has accepted.
 */
export function setPushCursor(db: WingLogDb, peer: string, table: string, seq: number): void {
  setSetting(db, pushKey(peer, table), String(seq))
}

/**
 * Forgets both cursors for a peer, and what is known of its counter, so the next sync with it starts from nothing in both directions: a new
 * account has none of the old one's rows, and a device pointed at a different one must not carry the first's place.
 *
 * @param db The database.
 * @param peer The peer.
 */
export function clearPeerCursors(db: WingLogDb, peer: string): void {
  db.delete(appSetting)
    .where(
      or(
        like(appSetting.key, `pullCursor:${peer}:%`),
        like(appSetting.key, `pushCursor:${peer}:%`),
        eq(appSetting.key, seenKey(peer)),
        eq(appSetting.key, epochKey(peer))
      )
    )
    .run()
}

/**
 * @param db The database.
 * @param table The synced table.
 * @param uuid The row's uuid.
 * @returns The row's own updated_at here, or undefined when there is no such row. A row pulled from a peer with the same one is the peer
 *   giving back what was just sent to it, which changes nothing and is not worth a line in the conflict log.
 */
export function localUpdatedAt(db: WingLogDb, table: string, uuid: string): string | null | undefined {
  switch (table) {
    case 'aircraft':
      return db.select({ at: aircraft.updatedAt }).from(aircraft).where(eq(aircraft.uuid, uuid)).get()?.at
    case 'flight':
      return db.select({ at: flight.updatedAt }).from(flight).where(eq(flight.uuid, uuid)).get()?.at
    case 'landing':
      return db.select({ at: landing.updatedAt }).from(landing).where(eq(landing.uuid, uuid)).get()?.at
    case 'airline':
      return db.select({ at: airline.updatedAt }).from(airline).where(eq(airline.uuid, uuid)).get()?.at
    case 'scheduledFlight':
      return db
        .select({ at: scheduledFlight.updatedAt })
        .from(scheduledFlight)
        .where(eq(scheduledFlight.uuid, uuid))
        .get()?.at
    case 'gsxRoutine':
      return db.select({ at: gsxRoutine.updatedAt }).from(gsxRoutine).where(eq(gsxRoutine.uuid, uuid)).get()
        ?.at
    default:
      return db
        .select({ at: flightInvoice.updatedAt })
        .from(flightInvoice)
        .where(eq(flightInvoice.uuid, uuid))
        .get()?.at
  }
}
