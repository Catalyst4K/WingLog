/**
 * Applies another computer's (or the cloud's) copy of a row to this database by merging it field by field (field-merge.ts), and decides
 * whether the result has to be sent on (winglog-backend docs/plans/flight-458-notes.md, step 5a). Used by the tables with a time per
 * field; airlines, invoices and GSX routines keep the whole-row rule (sync-rows.ts).
 */

import { eq } from 'drizzle-orm'
import type { WingLogDb } from './client'
import {
  mergeRow,
  normaliseFieldTimes,
  wholeRowTimes,
  type FieldTimes,
  type ParentUuids,
  type RowValues
} from './field-merge'
import { fieldUnits, type FieldUnits, type MergedTable } from './field-units'
import { aircraft, airline, flight, scheduledFlight } from './schema'
import { isoSendTime } from './sync-rows'

export interface MergeOutcome {
  /** True when something was taken from the incoming row. */
  applied: boolean
  /** True when the row got a time of this computer's own: it is not the incoming row, so it is left to be sent on. */
  restamped: boolean
}

/** The uuids an incoming row names its parents by, as they came: external data, so anything but text is ignored. */
export interface SenderParents {
  aircraftId?: unknown
  airlineId?: unknown
}

/** A row as it came: its identity, its time, its fields, and `fieldTimes` when the sender keeps them. */
export type IncomingRow = RowValues & { uuid: string; updatedAt?: string | null }

/**
 * @param table The table.
 * @returns Its units.
 */
function unitsOf(table: MergedTable): FieldUnits {
  if (table === aircraft) return fieldUnits(table, 'aircraft')
  if (table === flight) return fieldUnits(table, 'flight')
  if (table === scheduledFlight) return fieldUnits(table, 'scheduled_flight')
  return fieldUnits(table, 'landing')
}

/**
 * @param values A row.
 * @param raw Its field times as stored or received, or nothing for a row from before there were any.
 * @param units The table's units.
 * @param updatedAt The row's time, or '' for a row with none.
 * @returns The times that hold.
 */
function timesOf(values: RowValues, raw: unknown, units: FieldUnits, updatedAt: string): FieldTimes {
  if (updatedAt === '') return {}
  return raw == null ? wholeRowTimes(values, units, updatedAt) : normaliseFieldTimes(raw, units, updatedAt)
}

/**
 * @param a A time, or ''.
 * @param b Another.
 * @returns Now, or just after whichever of the two is later than now, so the row beats both copies wherever only the row's time is compared.
 */
export function laterThan(a: string, b: string): string {
  const after = (time: string): number => Date.parse(time) + 1 || 0
  return new Date(Math.max(Date.now(), after(a), after(b))).toISOString()
}

/**
 * @param db The database.
 * @param values A row here.
 * @returns The uuids of the aircraft and airline it belongs to.
 */
function ownParents(db: WingLogDb, values: RowValues): ParentUuids {
  const parents: ParentUuids = {}
  const tables = { aircraftId: aircraft, airlineId: airline }
  for (const [property, table] of Object.entries(tables)) {
    const id = values[property]
    if (typeof id !== 'number') continue
    const uuid = db.select({ uuid: table.uuid }).from(table).where(eq(table.id, id)).get()?.uuid
    if (uuid) parents[property] = uuid
  }
  return parents
}

/**
 * @param sender The parents an incoming row names.
 * @returns Those that are text.
 */
function sentParents(sender: SenderParents): ParentUuids {
  return Object.fromEntries(Object.entries(sender).filter((entry) => typeof entry[1] === 'string'))
}

/**
 * Merges a row into the one with the same uuid, or adds it.
 *
 * The row keeps the incoming time only when it ends up exactly as the incoming row and that time is the later. Otherwise a change here, or
 * something the sender lacks, gives it a time after both, which counts it as a change to send.
 *
 * @param db The database.
 * @param table The table.
 * @param input The incoming row, its parent references already local ids.
 * @param keep Properties this computer keeps by rule whatever the other copy says: they are neither merged nor compared.
 * @param parents The uuids the sender names the row's parents by, before any alias, to settle two different parents at equal times.
 * @returns What was taken, and whether the row was stamped to be sent on.
 */
export function mergeUpsert(
  db: WingLogDb,
  table: MergedTable,
  input: IncomingRow,
  keep: readonly string[] = [],
  parents: SenderParents = {}
): MergeOutcome {
  // Drizzle cannot type one query over a union of tables; the columns used here are on all of them.
  const target = table as typeof aircraft
  const units = unitsOf(table)
  const { uuid, updatedAt, fieldTimes: peerTimes, ...fields } = input
  const incomingUpdatedAt = updatedAt ?? ''
  const incomingTimes = timesOf(fields, peerTimes, units, incomingUpdatedAt)
  const existing = db.select().from(target).where(eq(target.uuid, uuid)).get() as RowValues | undefined
  if (!existing) {
    const row = { ...fields, uuid, updatedAt, fieldTimes: JSON.stringify(incomingTimes) }
    db.insert(target)
      .values(row as typeof aircraft.$inferInsert)
      .run()
    return { applied: true, restamped: false }
  }

  const theirs: RowValues = { ...fields }
  for (const property of keep) delete theirs[property]
  const localUpdatedAt = existing.updatedAt ? isoSendTime(existing.updatedAt as string) : ''
  const localTimes = timesOf(existing, existing.fieldTimes, units, localUpdatedAt)
  const merged = mergeRow(
    { values: existing, times: localTimes, parents: ownParents(db, existing) },
    { values: theirs, times: incomingTimes, parents: sentParents(parents) },
    units
  )
  const changed = Object.keys(merged.changes).length > 0
  const isTheirs = !merged.differsFromIncoming && incomingUpdatedAt > localUpdatedAt
  const restamped = !isTheirs && (changed || merged.differsFromIncoming)
  const stamp = isTheirs ? incomingUpdatedAt : restamped ? laterThan(localUpdatedAt, incomingUpdatedAt) : null
  const storedTimes = JSON.stringify(merged.times)
  // One transaction: the triggers time what the first write changes, and the second puts the merged times over that.
  db.transaction((tx) => {
    if (stamp !== null) {
      tx.update(target)
        .set({ ...merged.changes, updatedAt: stamp } as Partial<typeof aircraft.$inferInsert>)
        .where(eq(target.uuid, uuid))
        .run()
    }
    if (stamp !== null || storedTimes !== existing.fieldTimes) {
      tx.update(target).set({ fieldTimes: storedTimes }).where(eq(target.uuid, uuid)).run()
    }
  })
  return { applied: changed || isTheirs, restamped }
}
