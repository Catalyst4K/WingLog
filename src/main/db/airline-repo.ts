/**
 * The pilot's own airlines in the database (winglog-backend's docs/plans/virtual-airline.md, step 1): making, editing and deleting them, and
 * the lookups sync needs. Deleting is a soft delete, so a flight flown for a deleted airline still shows its name. Field checks (name,
 * codes, colour, logo) happen at the IPC boundary in step 3; what reaches here is already checked.
 */
import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { Airline, AirlineUpdate, DeleteAirlineOptions, NewAirline } from '@shared/ipc'
import type { WingLogDb } from './client'
import { softDeleteScheduledFlightsOfAircraft } from './scheduled-flight-repo'
import { aircraft, airline } from './schema'
import { nextStamp } from './stamp'

/**
 * @param row The `airline` row.
 * @returns The airline as the app sees it.
 */
function toAirline(row: typeof airline.$inferSelect): Airline {
  return {
    id: row.id,
    uuid: row.uuid,
    name: row.name,
    icao: row.icao,
    iata: row.iata,
    callsign: row.callsign,
    colour: row.colour,
    hubIcao: row.hubIcao,
    logo: row.logo,
    createdAt: row.createdAt,
    deletedAt: row.deletedAt
  }
}

/**
 * @param db The database.
 * @returns Every airline that isn't deleted, in the order they were made.
 */
export function listAirlines(db: WingLogDb): Airline[] {
  return db
    .select()
    .from(airline)
    .where(isNull(airline.deletedAt))
    .orderBy(asc(airline.createdAt), asc(airline.id))
    .all()
    .map(toAirline)
}

/**
 * @param db The database.
 * @returns Every airline, deleted ones too, by id: the logbook shows a deleted airline's name beside the flights flown for it.
 */
export function airlinesById(db: WingLogDb): Map<number, Airline> {
  return new Map(
    db
      .select()
      .from(airline)
      .all()
      .map((row) => [row.id, toAirline(row)])
  )
}

/**
 * @param db The database.
 * @param id The airline.
 * @returns The airline, a deleted one too, or undefined.
 */
export function getAirlineById(db: WingLogDb, id: number): Airline | undefined {
  const row = db.select().from(airline).where(eq(airline.id, id)).get()
  return row ? toAirline(row) : undefined
}

/**
 * @param db The database.
 * @param id The airline, as the renderer named it.
 * @returns The airline, or undefined when it is missing or deleted: for checking a choice the renderer made.
 */
export function getLiveAirlineById(db: WingLogDb, id: number): Airline | undefined {
  const row = db
    .select()
    .from(airline)
    .where(and(eq(airline.id, id), isNull(airline.deletedAt)))
    .get()
  return row ? toAirline(row) : undefined
}

/**
 * @param db The database.
 * @param uuid The airline's sync uuid.
 * @returns The local id, or undefined.
 */
export function getAirlineIdByUuid(db: WingLogDb, uuid: string): number | undefined {
  return db.select({ id: airline.id }).from(airline).where(eq(airline.uuid, uuid)).get()?.id
}

/**
 * @param db The database.
 * @param id The local id.
 * @returns The airline's sync uuid, or undefined when there is no such airline.
 */
export function getAirlineUuidById(db: WingLogDb, id: number): string | undefined {
  return db.select({ uuid: airline.uuid }).from(airline).where(eq(airline.id, id)).get()?.uuid
}

/**
 * Makes an airline.
 *
 * @param db The database.
 * @param input The airline, already checked.
 * @returns The new airline.
 */
export function createAirline(db: WingLogDb, input: NewAirline): Airline {
  const now = new Date().toISOString()
  const [row] = db
    .insert(airline)
    .values({ ...input, uuid: randomUUID(), createdAt: now, updatedAt: now })
    .returning()
    .all()
  return toAirline(row)
}

/**
 * Edits an airline.
 *
 * @param db The database.
 * @param input The airline's id and its new values, already checked.
 * @returns The updated airline, or undefined when it doesn't exist or is deleted.
 */
export function updateAirline(db: WingLogDb, input: AirlineUpdate): Airline | undefined {
  const { id, ...values } = input
  const [row] = db
    .update(airline)
    .set({ ...values, updatedAt: nextStamp(airline.updatedAt) })
    .where(and(eq(airline.id, id), isNull(airline.deletedAt)))
    .returning()
    .all()
  return row ? toAirline(row) : undefined
}

/**
 * Deletes an airline (decision 3 of the plan), all in one transaction so a failure part-way leaves nothing half done: the airline is
 * tombstoned; its aircraft's scheduled flights are deleted; its aircraft move to the personal fleet, retired unless the pilot keeps them
 * active; and its flights keep `airline_id`, so they show its name from the tombstoned row. An aircraft already retired or replaced stays so.
 *
 * @param db The database.
 * @param id The airline.
 * @param options Whether its aircraft stay active on the personal fleet.
 * @throws When the airline doesn't exist or is already deleted.
 */
export function deleteAirline(db: WingLogDb, id: number, options: DeleteAirlineOptions): void {
  if (!getLiveAirlineById(db, id)) throw new Error(`Airline ${id} not found`)
  const now = new Date().toISOString()
  db.transaction((tx) => {
    tx.update(airline)
      .set({ deletedAt: now, updatedAt: nextStamp(airline.updatedAt) })
      .where(eq(airline.id, id))
      .run()
    const own = and(eq(aircraft.airlineId, id), isNull(aircraft.deletedAt))
    for (const { aircraftId } of tx.select({ aircraftId: aircraft.id }).from(aircraft).where(own).all()) {
      softDeleteScheduledFlightsOfAircraft(tx, aircraftId, now)
    }
    if (!options.keepAircraftActive) {
      tx.update(aircraft)
        .set({ retiredAt: now, updatedAt: nextStamp(aircraft.updatedAt) })
        .where(and(own, isNull(aircraft.retiredAt), isNull(aircraft.replacedByAircraftId)))
        .run()
    }
    tx.update(aircraft)
      .set({ airlineId: null, updatedAt: nextStamp(aircraft.updatedAt) })
      .where(own)
      .run()
  })
}

/** An airline as a file names it: by name and code, never by id, since an id means nothing on another install. */
export interface AirlineReference {
  name: string | null
  icao: string | null
}

/**
 * Finds the airline on this install that a fleet or logbook file means (docs/plans/virtual-airline.md, step 1): by name, ignoring case, else by
 * ICAO code when exactly one airline has it. It never makes an airline, so a file from someone else's install puts its aircraft on the personal
 * fleet unless the pilot has made a matching airline.
 *
 * @param db The database.
 * @param reference What the file says.
 * @returns The local airline's id, or null for the personal fleet.
 */
export function findAirlineByReference(db: WingLogDb, reference: AirlineReference): number | null {
  const live = listAirlines(db)
  const name = reference.name?.trim().toLowerCase()
  if (name) {
    const byName = live.find((candidate) => candidate.name.trim().toLowerCase() === name)
    if (byName) return byName.id
  }
  const icao = reference.icao?.trim().toUpperCase()
  if (icao) {
    const byIcao = live.filter((candidate) => candidate.icao?.toUpperCase() === icao)
    if (byIcao.length === 1) return byIcao[0].id
  }
  return null
}
