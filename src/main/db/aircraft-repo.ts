/**
 * The fleet in the database: creating, editing, replacing, retiring and deleting aircraft, and the
 * sync helpers. Deleting is a soft delete, refused while the aircraft still has flights. An aircraft's scheduled flights
 * (docs/plans/virtual-airline.md) follow it: they move with a replacement and leave the Schedule when it is retired or deleted.
 */
import { randomUUID } from 'node:crypto'
import { and, eq, isNull, or, isNotNull, sql } from 'drizzle-orm'
import type { Aircraft, AircraftUpdate, NewAircraft } from '@shared/ipc'
import { t } from '../i18n'
import { aircraft, flight, scheduledFlight } from './schema'
import { getLiveAirlineById } from './airline-repo'
import type { WingLogDb } from './client'
import { mergeUpsert, type MergeOutcome } from './merge-upsert'
import { softDeleteScheduledFlightsOfAircraft } from './scheduled-flight-repo'
import { nextStamp } from './stamp'

/**
 * A database row as an Aircraft.
 *
 * @param row The `aircraft` row.
 * @returns The aircraft as the app sees it.
 */
function toAircraft(row: typeof aircraft.$inferSelect): Aircraft {
  return {
    id: row.id,
    registration: row.registration,
    icaoType: row.icaoType,
    operator: row.operator,
    operatorIata: row.operatorIata,
    operatorIcao: row.operatorIcao,
    simbriefAirframeId: row.simbriefAirframeId,
    simbriefType: row.simbriefType,
    simbriefAirframeDeveloper: row.simbriefAirframeDeveloper,
    simbriefAirframeEngines: row.simbriefAirframeEngines,
    simbriefAirframeRegistration: row.simbriefAirframeRegistration,
    currentIcao: row.currentIcao,
    createdAt: row.createdAt,
    replacedByAircraftId: row.replacedByAircraftId,
    retiredAt: row.retiredAt,
    photoThumbnailUrl: row.photoThumbnailUrl,
    photoUrl: row.photoUrl,
    customPhoto: row.customPhoto,
    planespottersPhotoUrl: row.planespottersPhotoUrl,
    planespottersPhotographer: row.planespottersPhotographer,
    planespottersPageUrl: row.planespottersPageUrl,
    airlineId: row.airlineId
  }
}

/**
 * @param db The database.
 * @param airlineId The airline an aircraft is being put in, or null/undefined for the personal fleet or no change.
 * @throws When it names an airline that doesn't exist or is deleted: the renderer's choice is checked here, not trusted.
 */
function checkAirlineExists(db: WingLogDb, airlineId: number | null | undefined): void {
  if (airlineId != null && !getLiveAirlineById(db, airlineId))
    throw new Error(`Airline ${airlineId} not found`)
}

/**
 * Every aircraft that isn't deleted.
 *
 * @param db The database.
 * @returns The aircraft, retired ones included.
 */
export function listAircraft(db: WingLogDb): Aircraft[] {
  return db.select().from(aircraft).where(isNull(aircraft.deletedAt)).all().map(toAircraft)
}

/**
 * Every aircraft's registration and type by id, deleted ones too: the logbook keeps the flights of an aircraft that has since gone.
 *
 * @param db The database.
 * @returns Each aircraft's registration and ICAO type, by id.
 */
export function aircraftIdentities(db: WingLogDb): Map<number, { registration: string; icaoType: string }> {
  const rows = db
    .select({ id: aircraft.id, registration: aircraft.registration, icaoType: aircraft.icaoType })
    .from(aircraft)
    .all()
  return new Map(rows.map((row) => [row.id, { registration: row.registration, icaoType: row.icaoType }]))
}

/** Filters out a soft-deleted aircraft — "is this registration already a live fleet
 *  aircraft", the semantic every caller actually wants (import dedup, OFP-to-fleet
 *  matching). One known edge case this doesn't solve: `registration` still carries a
 *  UNIQUE constraint at the schema level, so re-adding a registration that belonged to a
 *  now-deleted aircraft hits a raw constraint error on insert rather than a clean message —
 *  acceptable for how rarely aircraft are deleted at all, not solved here.
 *
 * @param db The database.
 * @param registration The registration, exactly as stored.
 * @returns The aircraft, or undefined.
 */
export function getAircraftByRegistration(db: WingLogDb, registration: string): Aircraft | undefined {
  const row = db
    .select()
    .from(aircraft)
    .where(and(eq(aircraft.registration, registration), isNull(aircraft.deletedAt)))
    .get()
  return row ? toAircraft(row) : undefined
}

/**
 * An aircraft by id, including a deleted one.
 *
 * @param db The database.
 * @param id The aircraft.
 * @returns The aircraft, or undefined.
 */
export function getAircraftById(db: WingLogDb, id: number): Aircraft | undefined {
  const row = db.select().from(aircraft).where(eq(aircraft.id, id)).get()
  return row ? toAircraft(row) : undefined
}

/**
 * An aircraft by id, never a deleted one: for checking an aircraft the renderer chose.
 *
 * @param db The database.
 * @param id The aircraft.
 * @returns The aircraft, or undefined when missing or deleted.
 */
export function getLiveAircraftById(db: WingLogDb, id: number): Aircraft | undefined {
  const row = db
    .select()
    .from(aircraft)
    .where(and(eq(aircraft.id, id), isNull(aircraft.deletedAt)))
    .get()
  return row ? toAircraft(row) : undefined
}

/**
 * See flight-repo.ts's getFlightIdByUuid for the shape/reasoning this mirrors.
 *
 * @param db The database.
 * @param uuid The aircraft's sync uuid.
 * @returns The local id, or undefined.
 */
export function getAircraftIdByUuid(db: WingLogDb, uuid: string): number | undefined {
  return db.select({ id: aircraft.id }).from(aircraft).where(eq(aircraft.uuid, uuid)).get()?.id
}

/**
 * The sync uuid of the aircraft with a registration.
 *
 * @param db The database.
 * @param registration The registration.
 * @returns The uuid, or undefined when there is no such aircraft.
 */
export function getAircraftUuidByRegistration(db: WingLogDb, registration: string): string | undefined {
  const all = db.select({ uuid: aircraft.uuid, registration: aircraft.registration }).from(aircraft).all()
  const wanted = registration.toUpperCase()
  // As typed first: two rows that differ only by case can exist on one computer, and each is then its own.
  const found =
    all.find((row) => row.registration === registration) ??
    all.find((row) => row.registration.toUpperCase() === wanted)
  return found?.uuid ?? undefined
}

/** The reverse of getAircraftIdByUuid — sync-engine.ts's push side needs an aircraft's
 *  uuid (not its local id, meaningless remotely) to serialize a flight's aircraftId.
 *
 * @param db The database.
 * @param id The local id.
 * @returns The sync uuid, null for a row without one, or undefined when missing.
 */
export function getAircraftUuidById(db: WingLogDb, id: number): string | null | undefined {
  return db.select({ uuid: aircraft.uuid }).from(aircraft).where(eq(aircraft.id, id)).get()?.uuid
}

// uuid/updatedAt (winglog-backend/docs/plans/cloud-sync.md) are set here rather than
// left to a DB default — see schema.ts's aircraft.uuid comment for why a DB-level default
// can't safely generate a distinct value per row for ALTER-TABLE-added columns; the same
// reasoning is why every write path sets both explicitly rather than relying on SQLite.
/**
 * Adds an aircraft to the fleet.
 *
 * @param db The database.
 * @param input The aircraft, already validated.
 * @param options How it came.
 * @param options.fillsGapsOnly True for a row read from a file, or added on a second computer: it then only fills what another computer's
 *   copy lacks, and never replaces a value recorded there (sync merges by field time, and such a row's fields have none). A later edit
 *   is timed as usual.
 * @returns The new aircraft.
 * @throws When `input.airlineId` names an airline that doesn't exist or is deleted.
 */
export function createAircraft(
  db: WingLogDb,
  input: NewAircraft,
  options: { fillsGapsOnly?: boolean } = {}
): Aircraft {
  checkAirlineExists(db, input.airlineId)
  const [row] = db
    .insert(aircraft)
    .values({
      ...input,
      uuid: randomUUID(),
      updatedAt: new Date().toISOString(),
      ...(options.fillsGapsOnly ? { fieldTimes: '{}' } : {})
    })
    .returning()
    .all()
  return toAircraft(row)
}

/**
 * Edits an aircraft.
 *
 * @param db The database.
 * @param input The aircraft's id and its new values, already validated.
 * @returns The updated aircraft, or undefined when it doesn't exist.
 * @throws When `input.airlineId` names an airline that doesn't exist or is deleted.
 */
export function updateAircraft(db: WingLogDb, input: AircraftUpdate): Aircraft | undefined {
  const { id, ...values } = input
  checkAirlineExists(db, values.airlineId)
  const [row] = db
    .update(aircraft)
    .set({ ...values, updatedAt: nextStamp(aircraft.updatedAt) })
    .where(eq(aircraft.id, id))
    .returning()
    .all()
  return row ? toAircraft(row) : undefined
}

/**
 * Sets an aircraft's operator ICAO, only while it has none. Writes that one column and leaves `updatedAt` alone, so it is not a change that
 * syncs: every device works the same value out of the same bundled airline list, so there is nothing to send.
 *
 * @param db The database.
 * @param id The aircraft.
 * @param operatorIcao The ICAO code to set.
 * @returns Whether a row was changed (false when it already had an ICAO or doesn't exist).
 */
export function fillMissingOperatorIcao(db: WingLogDb, id: number, operatorIcao: string): boolean {
  const result = db
    .update(aircraft)
    .set({ operatorIcao })
    .where(and(eq(aircraft.id, id), or(isNull(aircraft.operatorIcao), eq(aircraft.operatorIcao, ''))))
    .run()
  return result.changes > 0
}

/**
 * Soft-delete (winglog-backend/docs/plans/cloud-sync-v2.md #3a) — a tombstone, not a
 * hard DELETE, so the deletion itself propagates through cloud sync instead of the row
 * just vanishing locally and getting resurrected by the next pull. Refuses to delete while
 * any non-deleted flight still references this aircraft — previously an incidental
 * consequence of the FK constraint a hard DELETE ran into, now checked explicitly since a
 * tombstoned row no longer trips that constraint at all.
 *
 * @param db The database.
 * @param id The aircraft.
 * @throws When a flight that isn't deleted still uses it.
 */
export function deleteAircraft(db: WingLogDb, id: number): void {
  const hasActiveFlights = db
    .select({ id: flight.id })
    .from(flight)
    .where(and(eq(flight.aircraftId, id), isNull(flight.deletedAt)))
    .get()
  if (hasActiveFlights) {
    throw new Error(t('errors.aircraftHasFlights'))
  }
  const now = new Date().toISOString()
  db.transaction((tx) => {
    softDeleteScheduledFlightsOfAircraft(tx, id, now)
    tx.update(aircraft)
      .set({ deletedAt: now, updatedAt: nextStamp(aircraft.updatedAt) })
      .where(eq(aircraft.id, id))
      .run()
  })
}

export interface ReplaceAircraftInput {
  /** The aircraft being retired — every flight currently on it moves to replacementId. */
  retiredId: number
  /** The aircraft that takes over retiredId's flight history. */
  replacementId: number
}

/**
 * A livery/registration change on an airframe still being flown (winglog-backend's
 * docs/plans/aircraft-replacement.md) — reassigns every flight from `retiredId` onto
 * `replacementId` and marks `retiredId` retired, rather than deleting it, so Fleet can
 * still show "G-XXXX, retired, replaced by G-YYYY". A genuine retirement (an airframe
 * stops flying, an unrelated new one is added) needs none of this — just stop selecting
 * the old aircraft; that already works with what exists today.
 *
 * Both writes happen in one transaction — a partial merge (flights moved but the retired
 * flag never set, or vice versa) would be a worse state than either action alone.
 *
 * @param db The database.
 * @param input The aircraft to retire, and the one taking over its flights.
 * @returns The retired aircraft.
 * @throws When the two are the same, either is missing or deleted, or the first was already replaced.
 */
export function replaceAircraft(db: WingLogDb, input: ReplaceAircraftInput): Aircraft {
  const { retiredId, replacementId } = input
  if (retiredId === replacementId) throw new Error(t('errors.aircraftCannotReplaceSelf'))

  const retired = db
    .select()
    .from(aircraft)
    .where(and(eq(aircraft.id, retiredId), isNull(aircraft.deletedAt)))
    .get()
  if (!retired) throw new Error(`Aircraft ${retiredId} not found`)
  if (retired.replacedByAircraftId !== null) {
    throw new Error(t('errors.aircraftAlreadyReplaced', { registration: retired.registration }))
  }

  const replacement = db
    .select()
    .from(aircraft)
    .where(and(eq(aircraft.id, replacementId), isNull(aircraft.deletedAt)))
    .get()
  if (!replacement) throw new Error(`Aircraft ${replacementId} not found`)

  // Same uuid/updatedAt discipline as every other write path here (see the uuid comment
  // above) — uuid never changes after creation, but updatedAt must be bumped (nextStamp) on every row
  // this touches so cloud sync picks up both the reassigned flights and the retired flag.
  db.transaction((tx) => {
    tx.update(flight)
      .set({ aircraftId: replacementId, updatedAt: nextStamp(flight.updatedAt) })
      .where(eq(flight.aircraftId, retiredId))
      .run()
    tx.update(scheduledFlight)
      .set({ aircraftId: replacementId, updatedAt: nextStamp(scheduledFlight.updatedAt) })
      .where(and(eq(scheduledFlight.aircraftId, retiredId), isNull(scheduledFlight.deletedAt)))
      .run()
    tx.update(aircraft)
      .set({ replacedByAircraftId: replacementId, updatedAt: nextStamp(aircraft.updatedAt) })
      .where(eq(aircraft.id, retiredId))
      .run()
  })

  const row = db.select().from(aircraft).where(eq(aircraft.id, retiredId)).get()
  if (!row) throw new Error(`Aircraft ${retiredId} not found after replace`)
  return toAircraft(row)
}

/** Plain Retire (docs/plans/fleet-retire.md): the aircraft keeps its own flights and simply
 *  stops being selectable. Bumps updatedAt so cloud sync carries it. `currentIcao` is left
 *  as-is. Its scheduled flights are deleted with it. Rejects a missing, soft-deleted or already-retired (retired *or* replaced) one.
 *
 * @param db The database.
 * @param id The aircraft.
 * @returns The retired aircraft.
 * @throws When it's missing, deleted, or already retired or replaced.
 */
export function retireAircraft(db: WingLogDb, id: number): Aircraft {
  const row = db
    .select()
    .from(aircraft)
    .where(and(eq(aircraft.id, id), isNull(aircraft.deletedAt)))
    .get()
  if (!row) throw new Error(`Aircraft ${id} not found`)
  if (row.replacedByAircraftId !== null || row.retiredAt !== null) {
    throw new Error(t('errors.aircraftAlreadyRetired', { registration: row.registration }))
  }
  const now = new Date().toISOString()
  db.transaction((tx) => {
    softDeleteScheduledFlightsOfAircraft(tx, id, now)
    tx.update(aircraft)
      .set({ retiredAt: now, updatedAt: nextStamp(aircraft.updatedAt) })
      .where(eq(aircraft.id, id))
      .run()
  })
  return toAircraft({ ...row, retiredAt: now })
}

/** Reverses retireAircraft. A *replaced* aircraft can't come back this way — its flights
 *  were moved to the replacement, so reactivating it would resurrect an empty duplicate.
 *
 * @param db The database.
 * @param id The aircraft.
 * @returns The aircraft, back in service.
 * @throws When it's missing, deleted, replaced, or not retired.
 */
export function unretireAircraft(db: WingLogDb, id: number): Aircraft {
  const row = db
    .select()
    .from(aircraft)
    .where(and(eq(aircraft.id, id), isNull(aircraft.deletedAt)))
    .get()
  if (!row) throw new Error(`Aircraft ${id} not found`)
  if (row.replacedByAircraftId !== null) {
    throw new Error(t('errors.aircraftReplacedCannotUnretire', { registration: row.registration }))
  }
  if (row.retiredAt === null)
    throw new Error(t('errors.aircraftNotRetired', { registration: row.registration }))
  db.update(aircraft)
    .set({ retiredAt: null, updatedAt: nextStamp(aircraft.updatedAt) })
    .where(eq(aircraft.id, id))
    .run()
  return toAircraft({ ...row, retiredAt: null })
}

/**
 * Applies a pulled aircraft row by its sync uuid: merged field by field into the row already here (merge-upsert.ts), or added.
 *
 * A registration collision with a *different* uuid (the same aircraft typed in by hand on two machines before they ever synced) surfaces
 * as a thrown unique-constraint error, which sync-engine.ts catches per row rather than letting it abort the whole table.
 *
 * @param db The database.
 * @param input The pulled row, with `fieldTimes` when the sender keeps them.
 * @param keep Properties this computer keeps whatever the pulled row says (the registration of an aircraft known by another name there).
 * @returns What was taken, and whether the row is to be sent on.
 */
export function upsertAircraftByUuid(
  db: WingLogDb,
  input: Omit<typeof aircraft.$inferInsert, 'id'> & { uuid: string },
  keep: readonly string[] = []
): MergeOutcome {
  return mergeUpsert(db, aircraft, input, keep)
}

/**
 * Brings a deleted aircraft back, by sync uuid: another computer holds the same registration live, and the two are one aircraft. Stamped, so
 * the return reaches whoever holds the deletion. Does nothing to one that isn't deleted.
 *
 * @param db The database.
 * @param uuid The aircraft's sync uuid.
 */
export function reviveAircraft(db: WingLogDb, uuid: string): void {
  db.update(aircraft)
    .set({ deletedAt: null, updatedAt: nextStamp(aircraft.updatedAt) })
    .where(and(eq(aircraft.uuid, uuid), isNotNull(aircraft.deletedAt)))
    .run()
}

/**
 * Marks an aircraft's registration as set now, later than another computer's copy, so that this computer's name is the one that crosses.
 * The field-times trigger stamps only what changed, so the name's time is written after the row's.
 *
 * @param db The database.
 * @param uuid The aircraft's sync uuid.
 * @param after The time the other computer's copy gives its name.
 */
export function restampRegistration(db: WingLogDb, uuid: string, after: string): void {
  db.transaction((tx) => {
    tx.update(aircraft)
      .set({ updatedAt: nextStamp(aircraft.updatedAt, after) })
      .where(eq(aircraft.uuid, uuid))
      .run()
    tx.update(aircraft)
      .set({
        fieldTimes: sql`json_set(case when json_valid(${aircraft.fieldTimes}) then ${aircraft.fieldTimes} else '{}' end, '$.registration', ${aircraft.updatedAt})`
      })
      .where(eq(aircraft.uuid, uuid))
      .run()
  })
}

/**
 * Points an aircraft at the one that replaced it, by sync uuid, without touching its updatedAt:
 * sync-engine.ts sets this after a whole pull, once the replacing aircraft is certain to be here.
 *
 * @param db The database.
 * @param uuid The retired aircraft's sync uuid.
 * @param replacedByUuid The replacing aircraft's sync uuid.
 * @param onlyIfUnlinked Leave an aircraft that already has a replacement as it is: used for a row that lost to a newer one here, which may
 *   still know something this device doesn't.
 * @returns False when either aircraft isn't here or the link was left as it was, so nothing changed.
 */
export function linkReplacedAircraftByUuid(
  db: WingLogDb,
  uuid: string,
  replacedByUuid: string,
  onlyIfUnlinked = false
): boolean {
  const replacedById = getAircraftIdByUuid(db, replacedByUuid)
  if (replacedById === undefined || getAircraftIdByUuid(db, uuid) === undefined) return false
  const where = onlyIfUnlinked
    ? and(eq(aircraft.uuid, uuid), isNull(aircraft.replacedByAircraftId))
    : eq(aircraft.uuid, uuid)
  return db.update(aircraft).set({ replacedByAircraftId: replacedById }).where(where).run().changes > 0
}
