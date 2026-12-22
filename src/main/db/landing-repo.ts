/**
 * Touchdowns in the database: recording each one a flight makes, and the lists the Logbook and Fleet
 * show, newest first. Deleting a flight soft-deletes its landings with it.
 */
import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, isNull, ne } from 'drizzle-orm'
import type { AircraftLandingRow, Landing, NewLanding } from '@shared/ipc'
import { aircraft, flight, landing } from './schema'
import type { WingLogDb } from './client'
import { keptScoreVersion, parseKeptScore } from './kept-landing-score'
import { mergeUpsert, type MergeOutcome } from './merge-upsert'
import { nextStamp } from './stamp'

/**
 * A database row as a Landing.
 *
 * @param row The `landing` row.
 * @returns The landing as the app sees it.
 */
function toLanding(row: typeof landing.$inferSelect): Landing {
  return {
    id: row.id,
    flightId: row.flightId,
    seq: row.seq,
    icao: row.icao,
    touchdownTsUtc: row.touchdownTsUtc,
    verticalSpeedMs: row.verticalSpeedMs,
    gForce: row.gForce,
    pitchDeg: row.pitchDeg,
    bankDeg: row.bankDeg,
    headingTrueDeg: row.headingTrueDeg,
    indicatedAirspeedMs: row.indicatedAirspeedMs,
    groundSpeedMs: row.groundSpeedMs,
    windSpeedMs: row.windSpeedMs,
    windDirectionDeg: row.windDirectionDeg,
    headwindMs: row.headwindMs,
    crosswindMs: row.crosswindMs,
    crabDeg: row.crabDeg,
    runwayIdent: row.runwayIdent,
    distanceFromThresholdM: row.distanceFromThresholdM,
    centrelineOffsetM: row.centrelineOffsetM,
    flapSetting: row.flapSetting,
    touchdownSource: row.touchdownSource,
    runwaySource: row.runwaySource
  }
}

/** A landing with the score its row keeps (db/kept-landing-score.ts), which the screens are sent parsed, never as text. */
export type StoredLanding = Landing & { scoreJson: string | null }

/**
 * @param row The `landing` row.
 * @returns The landing with its kept score.
 */
function toStoredLanding(row: typeof landing.$inferSelect): StoredLanding {
  return { ...toLanding(row), scoreJson: row.scoreJson }
}

// Lives in src/shared so the host-side landing capture can use it without importing the database.
export type { NewLanding } from '@shared/ipc'

/** The flight's most recent touchdown — the one Logbook's landing card defaults to
 *  (winglog-backend's docs/plans/multiple-landings.md). Kept alongside
 *  listLandingsByFlight below for callers that only ever cared about "the" landing.
 *
 * @param db The database.
 * @param flightId The flight.
 * @returns The last landing, or undefined.
 */
export function getLandingByFlight(db: WingLogDb, flightId: number): Landing | undefined {
  const row = db
    .select()
    .from(landing)
    .where(and(eq(landing.flightId, flightId), isNull(landing.deletedAt)))
    .orderBy(desc(landing.seq))
    .get()
  return row ? toLanding(row) : undefined
}

/** Every non-deleted landing, ordered by flight then seq — for building per-flight summaries
 *  in one query instead of one query per flight.
 *
 * @param db The database.
 * @returns The landings.
 */
export function listLiveLandings(db: WingLogDb): StoredLanding[] {
  return db
    .select()
    .from(landing)
    .where(isNull(landing.deletedAt))
    .orderBy(asc(landing.flightId), asc(landing.seq))
    .all()
    .map(toStoredLanding)
}

/**
 * Every touchdown recorded for a flight, in the order they happened.
 *
 * @param db The database.
 * @param flightId The flight.
 * @returns Its landings, first touchdown first.
 */
export function listLandingsByFlight(db: WingLogDb, flightId: number): StoredLanding[] {
  return db
    .select()
    .from(landing)
    .where(and(eq(landing.flightId, flightId), isNull(landing.deletedAt)))
    .orderBy(asc(landing.seq))
    .all()
    .map(toStoredLanding)
}

/**
 * (flight_id, seq) is the unique target now, not flight_id alone — a flight can have many
 * touchdowns (winglog-backend's docs/plans/multiple-landings.md), but a re-capture of
 * the *same* touchdown (e.g. a replay) still replaces rather than duplicates. `set`
 * deliberately omits `uuid`: a re-capture of an existing landing keeps its original sync
 * identity rather than minting a new one, while a genuinely new row gets one from `values`
 * (winglog-backend/docs/plans/cloud-sync.md) — updatedAt bumps either way, so a
 * re-capture still re-syncs.
 *
 * @param db The database.
 * @param input The touchdown, with its flight and sequence number.
 * @param scoreJson Its score as kept, written with it; a re-captured landing never keeps the score of what it replaced.
 * @returns The stored landing.
 */
export function createLanding(db: WingLogDb, input: NewLanding, scoreJson: string | null = null): Landing {
  const now = new Date().toISOString()
  const [row] = db
    .insert(landing)
    .values({ ...input, scoreJson, uuid: randomUUID(), updatedAt: now })
    .onConflictDoUpdate({
      target: [landing.flightId, landing.seq],
      set: { ...input, scoreJson, updatedAt: nextStamp(landing.updatedAt) }
    })
    .returning()
    .all()
  return toLanding(row)
}

/** Fleet's per-aircraft landing history — one join, newest first. Aircraft with no
 *  landing records (the common case for a while) simply return an empty array.
 *
 * @param db The database.
 * @param aircraftId The fleet aircraft.
 * @returns Its landings, with each flight's number and airports.
 */
export function listLandingsByAircraft(
  db: WingLogDb,
  aircraftId: number
): (AircraftLandingRow & { scoreJson: string | null })[] {
  return db
    .select({
      landing: landing,
      flightNumber: flight.flightNumber,
      depIcao: flight.depIcao,
      arrIcao: flight.arrIcao
    })
    .from(landing)
    .innerJoin(flight, eq(landing.flightId, flight.id))
    .where(and(eq(flight.aircraftId, aircraftId), isNull(landing.deletedAt), isNull(flight.deletedAt)))
    .orderBy(desc(landing.touchdownTsUtc))
    .all()
    .map((row) => ({
      ...toStoredLanding(row.landing),
      flightNumber: row.flightNumber,
      depIcao: row.depIcao,
      arrIcao: row.arrIcao
    }))
}

/** Every touchdown across every non-deleted flight, newest first — the Logbook Landings
 *  sub-tab (winglog-backend's docs/plans/multiple-landings.md Phase 2/3), spanning the
 *  whole fleet rather than one aircraft (listLandingsByAircraft above).
 *
 * @param db The database.
 * @returns The landings, with each flight's number, airports and aircraft.
 */
export function listAllLandings(db: WingLogDb): (StoredLanding & {
  flightNumber: string | null
  aircraftRegistration: string
  depIcao: string
  arrIcao: string
})[] {
  return (
    db
      .select({
        landing: landing,
        flightNumber: flight.flightNumber,
        depIcao: flight.depIcao,
        arrIcao: flight.arrIcao,
        aircraftRegistration: aircraft.registration,
        simRegistration: flight.simRegistration
      })
      .from(landing)
      .innerJoin(flight, eq(landing.flightId, flight.id))
      // Left, not inner — a free flight tracked with no fleet aircraft has a null
      // flight.aircraftId, which would otherwise silently drop its landings from this list
      // entirely. simRegistration (below) stands in for the missing join instead.
      .leftJoin(aircraft, eq(flight.aircraftId, aircraft.id))
      .where(and(isNull(landing.deletedAt), isNull(flight.deletedAt)))
      .orderBy(desc(landing.touchdownTsUtc))
      .all()
      .map((row) => ({
        ...toStoredLanding(row.landing),
        flightNumber: row.flightNumber,
        depIcao: row.depIcao,
        arrIcao: row.arrIcao,
        aircraftRegistration: row.aircraftRegistration ?? row.simRegistration ?? '—'
      }))
  )
}

/**
 * How fast each touchdown of a completed flight went down, for the logbook's records (the smoothest landing).
 *
 * @param db The database.
 * @returns Each landing's flight and vertical speed in metres a second (negative going down).
 */
export function listCompletedFlightLandingSpeeds(
  db: WingLogDb
): { flightId: number; verticalSpeedMs: number }[] {
  return db
    .select({ flightId: landing.flightId, verticalSpeedMs: landing.verticalSpeedMs })
    .from(landing)
    .innerJoin(flight, eq(landing.flightId, flight.id))
    .where(and(isNull(landing.deletedAt), isNull(flight.deletedAt), eq(flight.status, 'completed')))
    .all()
}

/**
 * Applies a pulled landing row by its sync uuid: merged field by field into the row already here (merge-upsert.ts), or added.
 *
 * @param db The database.
 * @param input The pulled row, with `fieldTimes` when the sender keeps them.
 * @returns What was taken, and whether the row is to be sent on.
 */
export function upsertLandingByUuid(
  db: WingLogDb,
  input: Omit<typeof landing.$inferInsert, 'id'> & { uuid: string }
): MergeOutcome {
  return mergeUpsert(db, landing, input)
}

/**
 * Whether the flight already has this landing under a different uuid. Two devices that each recorded (or imported) the
 * same landing of the same flight hold it twice, and only one may exist per flight and touchdown number.
 *
 * @param db The database.
 * @param flightId The local flight.
 * @param seq The touchdown number on the flight.
 * @param uuid The uuid of the incoming landing.
 * @returns True when another live landing has that place.
 */
export function hasLandingUnderOtherUuid(
  db: WingLogDb,
  flightId: number,
  seq: number,
  uuid: string
): boolean {
  return (
    db
      .select({ id: landing.id })
      .from(landing)
      .where(
        and(
          eq(landing.flightId, flightId),
          eq(landing.seq, seq),
          isNull(landing.deletedAt),
          ne(landing.uuid, uuid)
        )
      )
      .get() !== undefined
  )
}

/**
 * Takes the score of another device's copy of a landing this computer holds under its own uuid: that copy is never applied, so
 * without this a computer that imported the landing would never be given its score. Taken when the landing here has none, or the
 * other row is the newer one and its score is not an older version's. `updatedAt` is left alone, so nothing is sent back for it.
 *
 * @param db The database.
 * @param flightId The local flight.
 * @param seq The touchdown number on the flight.
 * @param incoming The other copy's time (checked, in `toISOString`'s form) and score, the latter as it arrived.
 * @param incoming.updatedAt When the other row last changed.
 * @param incoming.scoreJson Its score text, or anything else it sent.
 */
export function adoptLandingScore(
  db: WingLogDb,
  flightId: number,
  seq: number,
  incoming: { updatedAt: string; scoreJson: unknown }
): void {
  const { scoreJson, updatedAt } = incoming
  if (typeof scoreJson !== 'string' || !parseKeptScore(scoreJson)) return
  const place = and(eq(landing.flightId, flightId), eq(landing.seq, seq), isNull(landing.deletedAt))
  const local = db
    .select({ scoreJson: landing.scoreJson, updatedAt: landing.updatedAt })
    .from(landing)
    .where(place)
    .get()
  if (!local || local.scoreJson === scoreJson) return
  const isNewer =
    updatedAt > (local.updatedAt ?? '') &&
    (keptScoreVersion(scoreJson) ?? 0) >= (keptScoreVersion(local.scoreJson) ?? 0)
  if (local.scoreJson !== null && !isNewer) return
  db.update(landing).set({ scoreJson }).where(place).run()
}
