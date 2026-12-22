/** Wire rows for airlines and scheduled flights. Parents travel by UUID. */
import { eq } from 'drizzle-orm'
import type { SyncRow } from '../backend/sync-client'
import { getAircraftIdByUuid, getAircraftUuidById } from '../db/aircraft-repo'
import type { WingLogDb } from '../db/client'
import { normaliseFieldTimes } from '../db/field-merge'
import { fieldUnits } from '../db/field-units'
import { laterThan, mergeUpsert } from '../db/merge-upsert'
import { airline, scheduledFlight } from '../db/schema'
import { shouldApplyPulledRow, checkedPeerTime } from '../db/sync-rows'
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
  return checkedPeerTime(value, Number.POSITIVE_INFINITY) !== null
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
  // A delete wins over an edit from either side, whichever is newer: an airline brought back by an offline rename would
  // come back without the aircraft and schedule its delete already moved away.
  const keepLocalDelete = existing?.deletedAt != null && data.deletedAt == null
  const remoteDelete = existing != null && existing.deletedAt == null && typeof data.deletedAt === 'string'
  const newer = shouldApplyPulledRow(existing, row.updatedAt)
  const applied = newer || remoteDelete
  // The row here is not the sender's when a delete on one side beat a later edit on the other: it gets a time after both, so it is sent on
  // and every computer ends up deleted.
  const olderDelete = !newer && remoteDelete
  const keptDelete = newer && keepLocalDelete
  const after = (): string => laterThan(existing?.updatedAt ?? '', row.updatedAt)
  db.transaction((tx) => {
    if (olderDelete) {
      tx.update(airline)
        .set({ deletedAt: data.deletedAt as string, updatedAt: after() })
        .where(eq(airline.uuid, row.uuid))
        .run()
    } else if (applied) {
      const values = {
        icao: null,
        iata: null,
        callsign: null,
        colour: null,
        hubIcao: null,
        logo: null,
        deletedAt: null,
        ...checked.fields,
        name: data.name as string,
        createdAt: data.createdAt as string,
        updatedAt: keptDelete ? after() : row.updatedAt,
        ...(keepLocalDelete ? { deletedAt: existing?.deletedAt } : {})
      }
      if (existing) tx.update(airline).set(values).where(eq(airline.uuid, row.uuid)).run()
      else
        tx.insert(airline)
          .values({ ...values, uuid: row.uuid })
          .run()
    }
    resolveAirlineReferences(tx, row.uuid)
  })
  return { ok: true, applied, keptLocal: olderDelete || keptDelete, uuid: row.uuid }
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
  const result = mergeUpsert(db, scheduledFlight, {
    ...checked.fields,
    fieldTimes: data.fieldTimes,
    aircraftId,
    uuid: row.uuid,
    updatedAt: row.updatedAt
  })
  return { ok: true, applied: result.applied, keptLocal: result.restamped, uuid: row.uuid }
}
