/**
 * Flights scheduled ahead, in the database (winglog-backend's docs/plans/virtual-airline.md, step 1). A row is an intention that touches
 * nothing until the pilot presses Fly now; Dispatch's Fly then links it to the flight it saved. Where a row is (waiting, in Dispatch,
 * flying, flown) is worked out when it is read, never stored, so a restart or another computer cannot disagree about it. Deleting is a soft
 * delete, and so is finishing: a flown row is tombstoned by `completeFlight`. Field checks happen at the IPC boundary in step 4.
 */
import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type {
  NewScheduledFlight,
  ScheduledFlight,
  ScheduledFlightState,
  ScheduledFlightUpdate
} from '@shared/ipc'
import type { WingLogDb } from './client'
import { resolveFlightUuid } from './flight-repo'
import { aircraft, flight, scheduledFlight } from './schema'
import { nextStamp } from './stamp'

/**
 * Where a row is, from the flight it names.
 *
 * @param db The database.
 * @param flightUuid The row's `flightUuid`.
 * @returns The state. A flight this computer does not hold at all is `flight-not-synced`, which is not the same as one that was deleted or
 *   abandoned (`fly-now` again): offering Fly now for a flight that has only not arrived yet would make a second flight.
 */
function stateOf(db: WingLogDb, flightUuid: string | null): ScheduledFlightState {
  if (flightUuid === null) return 'fly-now'
  const linked = db
    .select({ status: flight.status, deletedAt: flight.deletedAt })
    .from(flight)
    .where(eq(flight.uuid, resolveFlightUuid(db, flightUuid)))
    .get()
  if (!linked) return 'flight-not-synced'
  if (linked.deletedAt !== null || linked.status === 'abandoned') return 'fly-now'
  if (linked.status === 'planned') return 'in-dispatch'
  if (linked.status === 'active') return 'flying'
  return 'flown'
}

/**
 * @param db The database.
 * @param row The `scheduled_flight` row.
 * @returns The scheduled flight as the app sees it, with where it is.
 */
function toScheduledFlight(db: WingLogDb, row: typeof scheduledFlight.$inferSelect): ScheduledFlight {
  return {
    id: row.id,
    uuid: row.uuid,
    aircraftId: row.aircraftId,
    depIcao: row.depIcao,
    arrIcao: row.arrIcao,
    flightNumber: row.flightNumber,
    scheduledOutUtc: row.scheduledOutUtc,
    flightUuid: row.flightUuid,
    state: stateOf(db, row.flightUuid)
  }
}

/**
 * @param db The database.
 * @returns Every scheduled flight still to fly, soonest first: not deleted, and not flown (whose row is tombstoned when its flight is saved,
 *   and is hidden here on a computer where that has not arrived yet). Which aircraft is retired or deleted is not asked: those aircraft's
 *   rows are deleted with them.
 */
export function listScheduledFlights(db: WingLogDb): ScheduledFlight[] {
  return db
    .select()
    .from(scheduledFlight)
    .where(isNull(scheduledFlight.deletedAt))
    .orderBy(asc(scheduledFlight.scheduledOutUtc), asc(scheduledFlight.id))
    .all()
    .map((row) => toScheduledFlight(db, row))
    .filter((row) => row.state !== 'flown')
}

/**
 * @param db The database.
 * @param id The scheduled flight.
 * @returns It, or undefined when it doesn't exist or is deleted.
 */
export function getScheduledFlightById(db: WingLogDb, id: number): ScheduledFlight | undefined {
  const row = db
    .select()
    .from(scheduledFlight)
    .where(and(eq(scheduledFlight.id, id), isNull(scheduledFlight.deletedAt)))
    .get()
  return row ? toScheduledFlight(db, row) : undefined
}

/**
 * @param db The database.
 * @param uuid The scheduled flight's uuid, as Dispatch kept it with its plan.
 * @returns It, or undefined when it doesn't exist or is deleted.
 */
export function getScheduledFlightByUuid(db: WingLogDb, uuid: string): ScheduledFlight | undefined {
  const row = db
    .select()
    .from(scheduledFlight)
    .where(and(eq(scheduledFlight.uuid, uuid), isNull(scheduledFlight.deletedAt)))
    .get()
  return row ? toScheduledFlight(db, row) : undefined
}

/**
 * Schedules a flight.
 *
 * @param db The database.
 * @param input The flight, already checked.
 * @returns The new scheduled flight.
 * @throws When the aircraft doesn't exist or is deleted.
 */
export function createScheduledFlight(db: WingLogDb, input: NewScheduledFlight): ScheduledFlight {
  const plane = db
    .select({ deletedAt: aircraft.deletedAt })
    .from(aircraft)
    .where(eq(aircraft.id, input.aircraftId))
    .get()
  if (!plane || plane.deletedAt !== null) throw new Error(`Aircraft ${input.aircraftId} not found`)
  const now = new Date().toISOString()
  const [row] = db
    .insert(scheduledFlight)
    .values({ ...input, uuid: randomUUID(), createdAt: now, updatedAt: now })
    .returning()
    .all()
  return toScheduledFlight(db, row)
}

/**
 * Edits a scheduled flight.
 *
 * @param db The database.
 * @param input The scheduled flight's id and its new values, already checked.
 * @returns The updated scheduled flight, or undefined when it doesn't exist or is deleted.
 */
export function updateScheduledFlight(
  db: WingLogDb,
  input: ScheduledFlightUpdate
): ScheduledFlight | undefined {
  const { id, ...values } = input
  const [row] = db
    .update(scheduledFlight)
    .set({ ...values, updatedAt: nextStamp(scheduledFlight.updatedAt) })
    .where(and(eq(scheduledFlight.id, id), isNull(scheduledFlight.deletedAt)))
    .returning()
    .all()
  return row ? toScheduledFlight(db, row) : undefined
}

/**
 * Deletes a scheduled flight: a tombstone, so the deletion reaches the other computers.
 *
 * @param db The database.
 * @param id The scheduled flight.
 */
export function deleteScheduledFlight(db: WingLogDb, id: number): void {
  const now = new Date().toISOString()
  db.update(scheduledFlight)
    .set({ deletedAt: now, updatedAt: nextStamp(scheduledFlight.updatedAt) })
    .where(and(eq(scheduledFlight.id, id), isNull(scheduledFlight.deletedAt)))
    .run()
}

/**
 * Deletes every scheduled flight of an aircraft that is retired, deleted or leaving its airline (its flights leave the Schedule with it).
 * Written to run inside the caller's transaction.
 *
 * @param db The database, or the transaction.
 * @param aircraftId The aircraft.
 * @param now The time to stamp, ISO 8601 UTC, so one change is one time.
 */
export function softDeleteScheduledFlightsOfAircraft(db: WingLogDb, aircraftId: number, now: string): void {
  db.update(scheduledFlight)
    .set({ deletedAt: now, updatedAt: nextStamp(scheduledFlight.updatedAt) })
    .where(and(eq(scheduledFlight.aircraftId, aircraftId), isNull(scheduledFlight.deletedAt)))
    .run()
}

/**
 * Links a scheduled flight to the flight Dispatch's Fly just saved, the moment its row stops saying Fly now (decision 6 of the plan).
 *
 * @param db The database.
 * @param scheduledUuid The scheduled flight Dispatch kept with its plan.
 * @param flightUuid The saved flight.
 * @returns False, with nothing changed, unless the row exists and isn't deleted, the flight exists and isn't deleted, and the row isn't
 *   already linked to a live flight: the renderer's word is not enough, since a stale or forged uuid would otherwise steal another row.
 */
export function linkScheduledFlightToFlight(
  db: WingLogDb,
  scheduledUuid: string,
  flightUuid: string
): boolean {
  const row = db
    .select()
    .from(scheduledFlight)
    .where(and(eq(scheduledFlight.uuid, scheduledUuid), isNull(scheduledFlight.deletedAt)))
    .get()
  if (!row || stateOf(db, row.flightUuid) !== 'fly-now') return false
  const saved = db
    .select({ id: flight.id })
    .from(flight)
    .where(and(eq(flight.uuid, flightUuid), isNull(flight.deletedAt)))
    .get()
  if (!saved) return false
  const result = db
    .update(scheduledFlight)
    .set({ flightUuid, updatedAt: nextStamp(scheduledFlight.updatedAt) })
    .where(eq(scheduledFlight.id, row.id))
    .run()
  return result.changes > 0
}
