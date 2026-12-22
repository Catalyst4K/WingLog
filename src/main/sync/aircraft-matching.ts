/**
 * Which aircraft here another computer's aircraft row is about, when the two call it by different uuids: the alias between them, how a
 * first match is made (by registration, or through the copies the sender says it was matched with), what that does about deleted copies,
 * and when the other computer's registration for it counts.
 */
import {
  aircraftNameNow,
  rememberAircraftName,
  rememberMatchedName,
  seenAircraftName,
  type AircraftMatch,
  type SeenName
} from '../db/aircraft-merge-repo'
import {
  getAircraftIdByUuid,
  getAircraftUuidByRegistration,
  restampRegistration,
  reviveAircraft
} from '../db/aircraft-repo'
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

/** More copies of one aircraft than anyone has, and longer than any uuid or registration: the list comes from outside. */
const MAX_MATCHES = 20
const MAX_UUID_LENGTH = 128
const MAX_REGISTRATION_LENGTH = 32
const NAME_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/**
 * @param sent The `matched` list an aircraft row arrived with: outside data.
 * @returns Its entries that are well formed.
 */
function sentMatches(sent: unknown): AircraftMatch[] {
  if (!Array.isArray(sent)) return []
  return sent.slice(0, MAX_MATCHES).flatMap((entry: unknown) => {
    const { uuid, registration, at } = (entry ?? {}) as Record<string, unknown>
    if (typeof uuid !== 'string' || uuid === '' || uuid.length > MAX_UUID_LENGTH) return []
    if (typeof registration !== 'string' || registration.length > MAX_REGISTRATION_LENGTH) return []
    return [{ uuid, registration, at: typeof at === 'string' && NAME_TIME.test(at) ? at : '' }]
  })
}

/**
 * @param sent The `matched` list an aircraft row arrived with.
 * @returns The uuids of the copies it names.
 */
export function matchedUuids(sent: unknown): string[] {
  return sentMatches(sent).map((match) => match.uuid)
}

/**
 * @param a A registration.
 * @param b Another.
 * @returns True when they are the same: a registration's case does not count.
 */
function isSameRegistration(a: string, b: string): boolean {
  return a.toUpperCase() === b.toUpperCase()
}

/**
 * @param db The database.
 * @param sent The `matched` list an aircraft row arrived with.
 * @returns The aircraft here that one of those copies is, and the name the row had when the two were matched.
 */
function linkedAircraft(db: WingLogDb, sent: unknown): { uuid: string; name: SeenName } | undefined {
  for (const { uuid, registration, at } of sentMatches(sent)) {
    const ours = resolveAircraftUuid(db, uuid)
    if (getAircraftIdByUuid(db, ours) !== undefined) return { uuid: ours, name: { registration, at } }
  }
  return undefined
}

/**
 * @param db The database.
 * @param theirUuid The uuid on an arriving row.
 * @param sent The row's `matched` list.
 * @returns The aircraft here the row is already known to be about, by its uuid, an alias or that list; else undefined.
 */
export function knownAircraftUuid(db: WingLogDb, theirUuid: string, sent: unknown): string | undefined {
  const uuid = resolveAircraftUuid(db, theirUuid)
  return getAircraftIdByUuid(db, uuid) === undefined ? linkedAircraft(db, sent)?.uuid : uuid
}

/**
 * Matches a row under a uuid not known here to an aircraft here, and remembers the alias: the one a copy it was matched with elsewhere is,
 * whatever either is called now, or else the one with the same registration. A row renamed to a registration another aircraft here holds is
 * about that one. A match learned from the row's list is not sent on; one made by registration is.
 *
 * @param db The database.
 * @param theirUuid The uuid on the arriving row.
 * @param data The row's fields.
 * @param data.registration Its registration.
 * @param data.namedAt When its computer set that registration.
 * @param data.matched Its `matched` list.
 * @param data.deletedAt When it was deleted, if it was.
 * @returns The aircraft here, or undefined when the row is about none of them.
 */
export function matchUnknownAircraft(
  db: WingLogDb,
  theirUuid: string,
  data: { registration: string; namedAt: string; matched?: unknown; deletedAt?: unknown }
): string | undefined {
  const holder = getAircraftUuidByRegistration(db, data.registration)
  const found = linkedAircraft(db, data.matched)
  const isRenamedToHeld =
    found !== undefined &&
    holder !== undefined &&
    holder !== found.uuid &&
    !isSameRegistration(data.registration, found.name.registration)
  const linked = isRenamedToHeld ? undefined : found
  const ours = linked?.uuid ?? holder
  if (ours === undefined) return undefined
  setSetting(db, `aircraftAlias:${theirUuid}`, ours)
  const name = aircraftNameNow(db, ours)
  if (!linked && name) rememberMatchedName(db, theirUuid, name)
  meetFirstTime(db, theirUuid, ours, (data.deletedAt ?? null) !== null)
  if (linked) {
    // Matched elsewhere, the row may have been renamed since: the name it had then is what a rename is told from.
    rememberAircraftName(db, theirUuid, linked.name)
    const matchedAs = linked.name.registration
    // It still has that name and ours has another, set here before this computer knew of the copy: ours is the later name.
    if (
      name &&
      isSameRegistration(data.registration, matchedAs) &&
      !isSameRegistration(name.registration, matchedAs)
    ) {
      restampRegistration(db, ours, data.namedAt)
    }
  }
  return ours
}

/**
 * The first time another computer's aircraft is matched to one here. If one of the two is deleted, it is a removed duplicate and
 * the aircraft is the live one: a deleted row arriving is remembered so nothing is taken from it, and a live one brings ours back.
 *
 * @param db The database.
 * @param theirUuid The uuid the other computer knows it by.
 * @param ourUuid The aircraft here it was matched to.
 * @param isTheirsDeleted Whether the arriving row is deleted.
 */
function meetFirstTime(db: WingLogDb, theirUuid: string, ourUuid: string, isTheirsDeleted: boolean): void {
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
