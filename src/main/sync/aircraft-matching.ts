/**
 * Which aircraft here another computer's aircraft row is about, when the two call it by different uuids: the alias between them, what a
 * first match by registration does about deleted copies, and when the other computer's registration for it counts.
 */
import { seenAircraftName, type SeenName } from '../db/aircraft-merge-repo'
import { getAircraftUuidByRegistration, reviveAircraft } from '../db/aircraft-repo'
import type { WingLogDb } from '../db/client'
import { getSetting, setSetting } from '../db/settings-repo'

/**
 * The local uuid of an aircraft that another device created under a different uuid but the same
 * registration. Registrations are unique, so two devices that each add the same aircraft offline would
 * otherwise never merge: the second one to arrive could not be applied.
 *
 * @param db The database.
 * @param uuid The uuid on the incoming row, or on a flight's reference to it.
 * @returns The local uuid it stands for, or the same uuid when it has no alias.
 */
export function resolveAircraftUuid(db: WingLogDb, uuid: string): string {
  return getSetting(db, `aircraftAlias:${uuid}`) ?? uuid
}

/**
 * The first time another computer's aircraft is matched to one here by registration. If one of the two is deleted, it is a removed duplicate and
 * the aircraft is the live one: a deleted row arriving is remembered so nothing is taken from it, and a live one brings ours back.
 *
 * @param db The database.
 * @param theirUuid The uuid the other computer knows it by.
 * @param ourUuid The aircraft here with that registration.
 * @param isTheirsDeleted Whether the arriving row is deleted.
 */
export function meetByRegistration(
  db: WingLogDb,
  theirUuid: string,
  ourUuid: string,
  isTheirsDeleted: boolean
): void {
  if (isTheirsDeleted) setSetting(db, `aircraftAliasOfDeleted:${theirUuid}`, '1')
  else reviveAircraft(db, ourUuid)
}

/**
 * @param db The database.
 * @param theirUuid The uuid on an arriving row.
 * @param data The row's fields.
 * @returns True for a deleted duplicate that was matched to an aircraft here: it says nothing about that aircraft.
 */
export function isRemovedDuplicate(db: WingLogDb, theirUuid: string, data: Record<string, unknown>): boolean {
  return (data.deletedAt ?? null) !== null && !!getSetting(db, `aircraftAliasOfDeleted:${theirUuid}`)
}

/**
 * Whether an arriving aircraft row's registration is left out of the merge. A row reached through an alias is another computer's name for an
 * aircraft this one already has: the name it had when the two were matched must not rename this one, so it is merged only once that computer
 * has set it since, to another name or back to the same one (sync-stamps.md, R10). Nor is a registration another aircraft here holds taken: it is unique, and the row's other fields
 * must still arrive.
 *
 * @param db The database.
 * @param theirUuid The uuid on the arriving row.
 * @param uuid The aircraft here it is applied to.
 * @param theirs The registration on the arriving row, and when its computer set it.
 * @returns What to keep, and the name to note once the row is applied: none for a row under this computer's own uuid, or one whose
 *   registration is held, which is then looked at again when the row next arrives.
 */
export function aircraftNameRule(
  db: WingLogDb,
  theirUuid: string,
  uuid: string,
  theirs: SeenName
): { keep: string[]; noted: SeenName | undefined } {
  const holder = getAircraftUuidByRegistration(db, theirs.registration)
  const isHeld = holder !== undefined && holder !== uuid
  const isAlias = theirUuid !== uuid
  const seen = isAlias ? seenAircraftName(db, theirUuid) : undefined
  const isNameFromMatching =
    isAlias && (seen === undefined || (seen.registration === theirs.registration && theirs.at <= seen.at))
  return {
    keep: isHeld || isNameFromMatching ? ['registration'] : [],
    noted: isAlias && !isHeld ? theirs : undefined
  }
}
