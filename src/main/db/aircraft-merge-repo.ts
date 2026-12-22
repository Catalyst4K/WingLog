/**
 * Folding a second copy of an aircraft into the first, for sync. An aircraft renamed on one device (B-HNR to B-KQH) is not matched to the
 * other device's copy by registration, so it arrives as a new, empty aircraft; the flights that both devices hold then show it is the same
 * aircraft (sync-engine.ts applyFlight).
 *
 * And what another computer calls an aircraft it shares with this one under its own uuid (`aircraftNameSeen:<their uuid>`), with when it last
 * set that name, so that a rename over there can be told from the name it already had when the two were matched (DevVault
 * `Projects/WingLog/plans/sync-stamps.md`, R10). And what the aircraft was called here at that moment (`aircraftMatchedAs:<their uuid>`):
 * it is sent with the aircraft, so a computer that never saw the match can make it too, whatever the two are called by then.
 */

import { and, eq, isNull, like } from 'drizzle-orm'
import type { WingLogDb } from './client'
import { aircraft, appSetting, flight, scheduledFlight } from './schema'
import { getSetting, setSetting } from './settings-repo'
import { normaliseFieldTimes } from './field-merge'
import { fieldUnits } from './field-units'
import { isoSendTime } from './sync-rows'

/**
 * @param db The database.
 * @param uuid An aircraft's sync uuid.
 * @returns Its registration here, or undefined when there is no such aircraft.
 */
export function getAircraftRegistrationByUuid(db: WingLogDb, uuid: string): string | undefined {
  return db
    .select({ registration: aircraft.registration })
    .from(aircraft)
    .where(eq(aircraft.uuid, uuid))
    .get()?.registration
}

/** The name a computer last gave an aircraft, and when: its own registration field time, '' when it has none. */
export interface SeenName {
  registration: string
  at: string
}

/**
 * @param fieldTimes An aircraft row's field times, stored or as they arrived; nothing for a row from before there were any.
 * @param updatedAt The row's time, if it has one.
 * @returns When the row's registration was last set, or '' when nothing says.
 */
export function registrationTime(fieldTimes: unknown, updatedAt: string | null): string {
  if (updatedAt === null) return ''
  const at = isoSendTime(updatedAt)
  if (fieldTimes === null || fieldTimes === undefined) return at
  return normaliseFieldTimes(fieldTimes, fieldUnits(aircraft, 'aircraft'), at).registration ?? ''
}

/**
 * @param db The database.
 * @param theirUuid The uuid another computer calls an aircraft by.
 * @returns What that computer last called it, or undefined when nothing has been noted since the two were matched.
 */
export function seenAircraftName(db: WingLogDb, theirUuid: string): SeenName | undefined {
  const raw = getSetting(db, `aircraftNameSeen:${theirUuid}`)
  return raw === undefined ? undefined : (JSON.parse(raw) as SeenName)
}

/**
 * @param db The database.
 * @param theirUuid The uuid another computer calls an aircraft by.
 * @param name What it calls it now.
 */
export function rememberAircraftName(db: WingLogDb, theirUuid: string, name: SeenName): void {
  setSetting(db, `aircraftNameSeen:${theirUuid}`, JSON.stringify(name))
}

/** A copy an aircraft was matched with, as it is sent: that copy's uuid, and the name and its time when the two were matched. */
export interface AircraftMatch extends SeenName {
  uuid: string
}

/**
 * @param db The database.
 * @param uuid An aircraft here.
 * @returns What it is called now, or undefined when there is no such aircraft.
 */
export function aircraftNameNow(db: WingLogDb, uuid: string): SeenName | undefined {
  const row = db.select().from(aircraft).where(eq(aircraft.uuid, uuid)).get()
  return row && { registration: row.registration, at: registrationTime(row.fieldTimes, row.updatedAt) }
}

/**
 * Notes what an aircraft was called here when another computer's copy was first matched to it. The first note stands.
 *
 * @param db The database.
 * @param theirUuid The uuid the other computer calls it by.
 * @param name What it was called then.
 */
export function rememberMatchedName(db: WingLogDb, theirUuid: string, name: SeenName): void {
  const key = `aircraftMatchedAs:${theirUuid}`
  if (getSetting(db, key) === undefined) setSetting(db, key, JSON.stringify(name))
}

/**
 * @param db The database.
 * @param uuid An aircraft here.
 * @returns The copies it was matched with by registration, to send with it. One matched by an earlier build has no name noted, and is left out.
 */
export function aircraftMatches(db: WingLogDb, uuid: string): AircraftMatch[] {
  const aliases = db
    .select({ key: appSetting.key })
    .from(appSetting)
    .where(and(like(appSetting.key, 'aircraftAlias:%'), eq(appSetting.value, uuid)))
    .all()
  return aliases.flatMap(({ key }) => {
    const theirUuid = key.slice('aircraftAlias:'.length)
    const raw = getSetting(db, `aircraftMatchedAs:${theirUuid}`)
    return raw === undefined ? [] : [{ uuid: theirUuid, ...(JSON.parse(raw) as SeenName) }]
  })
}

/**
 * Folds an aircraft with no flights of its own into another, and leaves an alias so a later row that names the folded one finds the other.
 * The folded row is deleted outright, not tombstoned: a tombstone would travel to the other device, where that uuid may be its real aircraft.
 * Does nothing when the aircraft is not an empty copy: it has a live flight, it has been replaced or has replaced another.
 *
 * @param db The database.
 * @param fromId The local aircraft that is only a second copy.
 * @param intoId The local aircraft it is a copy of.
 * @param incomingUuid The uuid the other device calls the copy by, when that is not the copy's own (it may already be an alias).
 * @returns True when the copy was folded in.
 */
export function mergeEmptyAircraft(
  db: WingLogDb,
  fromId: number,
  intoId: number,
  incomingUuid?: string
): boolean {
  if (fromId === intoId) return false
  const from = db.select().from(aircraft).where(eq(aircraft.id, fromId)).get()
  const into = db.select().from(aircraft).where(eq(aircraft.id, intoId)).get()
  if (!from?.uuid || !into?.uuid || from.deletedAt !== null || into.deletedAt !== null) return false
  if (from.replacedByAircraftId !== null) return false
  if (db.select({ id: aircraft.id }).from(aircraft).where(eq(aircraft.replacedByAircraftId, fromId)).get())
    return false
  if (
    db
      .select({ id: flight.id })
      .from(flight)
      .where(and(eq(flight.aircraftId, fromId), isNull(flight.deletedAt)))
      .get()
  )
    return false
  const fromUuid = from.uuid
  const intoUuid = into.uuid
  db.transaction((tx) => {
    // Deleted flights still point at the copy; they move too, or the delete would break their reference.
    tx.update(flight).set({ aircraftId: intoId }).where(eq(flight.aircraftId, fromId)).run()
    // Scheduled flights too, deleted ones included: the delete below would fail on a row that still points at the copy, and the pull stops there.
    tx.update(scheduledFlight).set({ aircraftId: intoId }).where(eq(scheduledFlight.aircraftId, fromId)).run()
    // Anything that already stood for the copy now stands for the aircraft it was folded into. What those were matched to the copy by is not
    // sent from here on: a fold joins two registrations, and a computer told of that link would take one of its aircraft for the other.
    const older = tx
      .select({ key: appSetting.key })
      .from(appSetting)
      .where(and(like(appSetting.key, 'aircraftAlias:%'), eq(appSetting.value, fromUuid)))
      .all()
    const unmatched = older
      .map(({ key }) => key.slice('aircraftAlias:'.length))
      .concat(incomingUuid ?? fromUuid)
    for (const uuid of unmatched) {
      tx.delete(appSetting)
        .where(eq(appSetting.key, `aircraftMatchedAs:${uuid}`))
        .run()
    }
    tx.update(appSetting)
      .set({ value: intoUuid })
      .where(and(like(appSetting.key, 'aircraftAlias:%'), eq(appSetting.value, fromUuid)))
      .run()
    setSetting(tx, `aircraftAlias:${fromUuid}`, intoUuid)
    if (incomingUuid !== undefined) setSetting(tx, `aircraftAlias:${incomingUuid}`, intoUuid)
    // The copy's name is the one the other computer has for it: that name must not rename the aircraft it is folded into.
    const theirUuid = incomingUuid ?? fromUuid
    if (seenAircraftName(tx, theirUuid) === undefined) {
      const name = { registration: from.registration, at: registrationTime(from.fieldTimes, from.updatedAt) }
      rememberAircraftName(tx, theirUuid, name)
    }
    tx.delete(aircraft).where(eq(aircraft.id, fromId)).run()
  })
  return true
}
