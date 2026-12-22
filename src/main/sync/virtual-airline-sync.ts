/** Wire rows for airlines and scheduled flights. Parents travel by UUID. */
import { eq } from 'drizzle-orm'
import type { SyncRow } from '../backend/sync-client'
import { getAircraftIdByUuid, getAircraftUuidById } from '../db/aircraft-repo'
import type { WingLogDb } from '../db/client'
import { normaliseFieldTimes } from '../db/field-merge'
import { fieldUnits } from '../db/field-units'
import { laterThan, mergeUpsert } from '../db/merge-upsert'
import { airline, scheduledFlight } from '../db/schema'
import { checkedPeerTime, chooseWholeRow, type WholeRow, type WholeRowChoice } from '../db/sync-rows'
import { resolveAirlineReferences } from './sync-airline-reference'
import { validateSyncFields } from './sync-row-validation'
import { missingParent, type ApplyResult } from './sync-engine'

/**
 * @param db Local database.
 * @param uuid Airline UUID.
 * @returns The airline row, or null if missing.
 */
export function serializeAirline(db: WingLogDb, uuid: string): SyncRow | null {
  const row = db.select().from(airline).where(eq(airline.uuid, uuid)).get()
  if (!row) return null
  const { name, icao, iata, callsign, colour, hubIcao, logo, createdAt, deletedAt } = row
  return {
    uuid,
    updatedAt: row.updatedAt,
    data: JSON.stringify({ name, icao, iata, callsign, colour, hubIcao, logo, createdAt, deletedAt })
  }
}

/**
 * @param db Local database.
 * @param uuid Scheduled flight UUID.
 * @returns The schedule row, or null if missing or its aircraft has no UUID.
 */
export function serializeScheduledFlight(db: WingLogDb, uuid: string): SyncRow | null {
  const row = db.select().from(scheduledFlight).where(eq(scheduledFlight.uuid, uuid)).get()
  if (!row) return null
  const aircraftUuid = getAircraftUuidById(db, row.aircraftId)
  if (!aircraftUuid) return null
  const { depIcao, arrIcao, flightNumber, scheduledOutUtc, flightUuid, createdAt, deletedAt } = row
  const fieldTimes =
    row.fieldTimes === null
      ? undefined
      : normaliseFieldTimes(row.fieldTimes, fieldUnits(scheduledFlight, 'scheduled_flight'), row.updatedAt)
  return {
    uuid,
    updatedAt: row.updatedAt,
    data: JSON.stringify({
      aircraftUuid,
      depIcao,
      arrIcao,
      flightNumber,
      scheduledOutUtc,
      flightUuid,
      createdAt,
      deletedAt,
      fieldTimes
    })
  }
}

function validText(value: unknown, max: number): boolean {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/\p{Cc}/u.test(value)
}

function matches(value: unknown, regex: RegExp): boolean {
  return value == null || (typeof value === 'string' && regex.test(value))
}

function validDate(value: unknown): value is string {
  return checkedPeerTime(value) !== null
}

function validAirline(data: Record<string, unknown>): boolean {
  return (
    validText(data.name, 80) &&
    matches(data.icao, /^[A-Z]{3}$/) &&
    matches(data.iata, /^[A-Z0-9]{2}$/) &&
    (data.callsign == null || validText(data.callsign, 40)) &&
    matches(data.colour, /^#[0-9a-fA-F]{6}$/) &&
    matches(data.hubIcao, /^[A-Z0-9]{4}$/) &&
    validDate(data.createdAt) &&
    (data.deletedAt == null || validDate(data.deletedAt))
  )
}

/**
 * @param data The incoming airline's fields, already checked.
 * @param fields Those of them that are columns.
 * @returns The airline's own fields, as an incoming row sets them: a field it leaves out is empty.
 */
function airlineValues(
  data: Record<string, unknown>,
  fields: Record<string, unknown>
): typeof airline.$inferInsert {
  return {
    icao: null,
    iata: null,
    callsign: null,
    colour: null,
    hubIcao: null,
    logo: null,
    deletedAt: null,
    ...fields,
    name: data.name as string,
    createdAt: data.createdAt as string
  } as typeof airline.$inferInsert
}

/**
 * @param row An airline, here or incoming.
 * @returns It as `chooseWholeRow` compares it. The order of the fields must never change, or two versions would disagree.
 */
function wholeAirline<T extends typeof airline.$inferInsert>(
  row: T
): WholeRow & { updatedAt: T['updatedAt'] } {
  const { name, icao, iata, callsign, colour, hubIcao, logo, createdAt } = row
  const content = [name, icao, iata, callsign, colour, hubIcao, logo, createdAt].map((field) => field ?? null)
  return { updatedAt: row.updatedAt, deletedAt: row.deletedAt, content: JSON.stringify(content) }
}

/** What applying an airline row writes. */
interface AirlineWrite {
  values: Partial<typeof airline.$inferInsert> | typeof airline.$inferInsert | null
  applied: boolean
  /** The row here is not the sender's, so it has a time after both and is sent on. */
  isStamped: boolean
}

/**
 * A delete wins over an edit from either side, whichever is newer: an airline brought back by an offline rename would come back without the
 * aircraft and schedule its delete already moved away. A delete that beats a later edit, or an edit that a delete here beats, gets a time after
 * both, so every computer ends up deleted.
 *
 * @param existing The airline here, if there is one.
 * @param theirs The incoming airline, with its time.
 * @returns What to write, or null values when nothing changes.
 */
function airlineWrite(
  existing: typeof airline.$inferSelect | undefined,
  theirs: typeof airline.$inferInsert & { updatedAt: string }
): AirlineWrite {
  const choice: WholeRowChoice = chooseWholeRow(existing && wholeAirline(existing), wholeAirline(theirs))
  const after = (): string => laterThan(existing?.updatedAt ?? '', theirs.updatedAt)
  const isMineDeleted = existing?.deletedAt != null && theirs.deletedAt == null
  if (choice === 'stampMine') return { values: { updatedAt: after() }, applied: true, isStamped: true }
  if (choice === 'stampTheirs')
    return { values: { ...theirs, updatedAt: after() }, applied: true, isStamped: true }
  if (choice === 'take') {
    const values = isMineDeleted ? { ...theirs, deletedAt: existing.deletedAt, updatedAt: after() } : theirs
    return { values, applied: true, isStamped: isMineDeleted }
  }
  if (existing && existing.deletedAt == null && theirs.deletedAt != null) {
    return { values: { deletedAt: theirs.deletedAt, updatedAt: after() }, applied: true, isStamped: true }
  }
  return { values: null, applied: false, isStamped: false }
}

/**
 * @param db Local database.
 * @param row Incoming airline identity and time.
 * @param data Parsed airline fields.
 * @returns The outcome of applying the whole airline row.
 */
export function applyAirline(db: WingLogDb, row: SyncRow, data: Record<string, unknown> | null): ApplyResult {
  if (!data || !validAirline(data)) return { ok: false, error: 'malformed airline data' }
  const checked = validateSyncFields(airline, data)
  if (!checked.ok) return checked
  const existing = db.select().from(airline).where(eq(airline.uuid, row.uuid)).get()
  const theirs = { ...airlineValues(data, checked.fields), updatedAt: row.updatedAt }
  const { values, applied, isStamped } = airlineWrite(existing, theirs)
  db.transaction((tx) => {
    if (values && existing) tx.update(airline).set(values).where(eq(airline.uuid, row.uuid)).run()
    else if (values)
      tx.insert(airline)
        .values({ ...theirs, uuid: row.uuid })
        .run()
    resolveAirlineReferences(tx, row.uuid)
  })
  return { ok: true, applied, keptLocal: isStamped, uuid: row.uuid }
}

function validSchedule(data: Record<string, unknown>): boolean {
  const airport = /^[A-Z0-9]{4}$/
  return (
    validText(data.aircraftUuid, 128) &&
    typeof data.depIcao === 'string' &&
    airport.test(data.depIcao) &&
    typeof data.arrIcao === 'string' &&
    airport.test(data.arrIcao) &&
    matches(data.flightNumber, /^[0-9]{1,4}[A-Z]?$/) &&
    validDate(data.scheduledOutUtc) &&
    validDate(data.createdAt) &&
    (data.flightUuid == null || validText(data.flightUuid, 128)) &&
    (data.deletedAt == null || validDate(data.deletedAt))
  )
}

/**
 * @param db Local database.
 * @param row Incoming schedule row identity and time.
 * @param data Parsed schedule fields.
 * @param resolveAircraft Resolves the sender's aircraft UUID on this device.
 * @returns The result of the per-field merge.
 */
export function applyScheduledFlight(
  db: WingLogDb,
  row: SyncRow,
  data: Record<string, unknown> | null,
  resolveAircraft: (db: WingLogDb, uuid: string) => string
): ApplyResult {
  if (!data || !validSchedule(data)) return { ok: false, error: 'malformed scheduled flight data' }
  const checked = validateSyncFields(scheduledFlight, data, ['aircraftId'])
  if (!checked.ok) return checked
  const aircraftUuid = data.aircraftUuid as string
  const aircraftId = getAircraftIdByUuid(db, resolveAircraft(db, aircraftUuid))
  if (aircraftId === undefined) return missingParent('aircraft', aircraftUuid)
  const result = mergeUpsert(
    db,
    scheduledFlight,
    { ...checked.fields, fieldTimes: data.fieldTimes, aircraftId, uuid: row.uuid, updatedAt: row.updatedAt },
    [],
    { aircraftId: aircraftUuid }
  )
  return { ok: true, applied: result.applied, keptLocal: result.restamped, uuid: row.uuid }
}
