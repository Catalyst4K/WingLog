/**
 * The rule every synced table follows (winglog-backend/docs/plans/cloud-sync.md): whether a pulled row replaces the local one. Which rows a
 * push sends is not decided here: the change counter does (sync_change, winglog-backend docs/plans/sync-cursors.md). The four tables' repos
 * (aircraft, flight, landing, flight invoice) each call this.
 */

import { hasLocalOnlyGoArounds, mergeGoAroundsJson } from '@shared/go-arounds'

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

/** The most a peer's row time may be ahead of this computer's clock: a clock running fast, no more. A far-future time would win every conflict. */
export const MAX_PEER_TIME_AHEAD_MS = 24 * 60 * 60 * 1000

/** A UTC time as `toISOString` writes it, with 0 to 3 fractional digits (the shape the cloud accepts). */
const PEER_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/

/**
 * Checks the `updatedAt` of a row from another computer or the cloud, which is only text until it is checked (winglog-backend's
 * docs/plans/security-audit-v2.md, M2). Last write wins compares these as text, so a value that is not a real time in `toISOString`'s shape
 * can sort after every real one and make the row refuse every later edit; so can a far-future one.
 *
 * @param value The row's `updatedAt`.
 * @param now This computer's clock, in milliseconds.
 * @returns The time written as `toISOString` writes it, or null when it is not a real UTC time or is more than a day ahead of `now`.
 */
export function checkedPeerTime(value: unknown, now: number): string | null {
  const time = realPeerTime(value)
  return time === null || time > now + MAX_PEER_TIME_AHEAD_MS ? null : new Date(time).toISOString()
}

/**
 * @param value A row's `updatedAt` from another computer or the cloud.
 * @param now This computer's clock, in milliseconds.
 * @returns True when it is a real UTC time that is refused only for being more than a day ahead of `now`: either the peer's clock is fast or
 *   this one's is slow, which only time tells apart, so the row is kept to try again rather than passed over (security-audit-v2, step 23).
 */
export function isPeerTimeAhead(value: unknown, now: number): boolean {
  const time = realPeerTime(value)
  return time !== null && time > now + MAX_PEER_TIME_AHEAD_MS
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

/**
 * The values to write when a pulled copy of a flight replaces the local row: the pulled row's, with the go-arounds of both kept. A go-around is
 * never taken away, so an older copy of the flight from another computer cannot wipe one the sim PC saved (Callum, 2026-11-30). When that kept a
 * go-around the pulled row lacked, the row's time moves on past the pulled row's, so the other computer accepts it when it is sent back (the
 * callers leave such a row unmarked as coming from that computer: sync-engine.ts's `keptLocal`).
 *
 * @param existing The local row.
 * @param incoming The pulled row's values.
 * @returns The values to write over the local row.
 */
export function keepGoArounds<T extends { goAroundsJson?: string | null; updatedAt?: string | null }>(
  existing: { goAroundsJson: string | null },
  incoming: T
): T {
  const goAroundsJson = mergeGoAroundsJson(existing.goAroundsJson, incoming.goAroundsJson)
  if (!hasLocalOnlyGoArounds(existing.goAroundsJson, incoming.goAroundsJson))
    return { ...incoming, goAroundsJson }
  // Later than the pulled row's time even when this computer's clock is behind it, or the other computer would refuse the row coming back.
  const after = Math.max(Date.now(), Date.parse(incoming.updatedAt ?? '') + 1 || 0)
  return { ...incoming, goAroundsJson, updatedAt: new Date(after).toISOString() }
}
