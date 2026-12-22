/**
 * A flight's recorded track points: written once a second while tracking, listed in order for the
 * map, and marked or re-segmented by the resume cleanup. Never synced.
 */
import { and, asc, eq, isNull, like, notExists, sql } from 'drizzle-orm'
import type { NewTrackPoint, TrackPoint } from '@shared/ipc'
import type { TrackCleanupResult } from '../tracking/resume-cleanup'
import { appSetting, flight, trackPoint } from './schema'
import type { WingLogDb } from './client'

/**
 * A database row as a TrackPoint.
 *
 * @param row The `track_point` row.
 * @returns The point as the app sees it.
 */
function toTrackPoint(row: typeof trackPoint.$inferSelect): TrackPoint {
  return {
    id: row.id,
    flightId: row.flightId,
    tsUtc: row.tsUtc,
    latitude: row.latitude,
    longitude: row.longitude,
    altitudeM: row.altitudeM,
    pressureAltitudeM: row.pressureAltitudeM,
    altitudeAglM: row.altitudeAglM,
    indicatedAirspeedMs: row.indicatedAirspeedMs,
    machSpeed: row.machSpeed,
    groundSpeedMs: row.groundSpeedMs,
    verticalSpeedMs: row.verticalSpeedMs,
    headingTrueDeg: row.headingTrueDeg,
    pitchDeg: row.pitchDeg,
    bankDeg: row.bankDeg,
    phase: row.phase,
    onGround: row.onGround,
    fuelKg: row.fuelKg,
    gForce: row.gForce,
    windSpeedMs: row.windSpeedMs,
    windDirectionDeg: row.windDirectionDeg,
    resumeSegment: row.resumeSegment,
    simRate: row.simRate,
    excludedReason: row.excludedReason
  }
}

/**
 * Records one track point.
 *
 * @param db The database.
 * @param input The point.
 * @returns The stored point.
 */
export function createTrackPoint(db: WingLogDb, input: NewTrackPoint): TrackPoint {
  const [row] = db.insert(trackPoint).values(input).returning().all()
  return toTrackPoint(row)
}

/**
 * A flight's track points.
 *
 * @param db The database.
 * @param flightId The flight.
 * @returns Its points in recording order, excluded ones included.
 */
export function listTrackPoints(db: WingLogDb, flightId: number): TrackPoint[] {
  return db
    .select()
    .from(trackPoint)
    .where(eq(trackPoint.flightId, flightId))
    .orderBy(asc(trackPoint.id))
    .all()
    .map(toTrackPoint)
}

/**
 * A flight's track points exactly as stored, for a twin to copy: every column except the ids, which mean nothing on another computer.
 *
 * @param db The database.
 * @param flightId The flight.
 * @param offset How many points to skip, in recording order.
 * @param limit The most to return.
 * @returns The points' fields.
 */
export function listTrackPointRows(
  db: WingLogDb,
  flightId: number,
  offset: number,
  limit: number
): Record<string, unknown>[] {
  return db
    .select()
    .from(trackPoint)
    .where(eq(trackPoint.flightId, flightId))
    .orderBy(asc(trackPoint.id))
    .limit(limit)
    .offset(offset)
    .all()
    .map((row) => {
      const fields: Record<string, unknown> = { ...row }
      // The ids mean nothing on another computer.
      delete fields.id
      delete fields.flightId
      return fields
    })
}

/**
 * @param db The database.
 * @param flightId The flight.
 * @returns How many track points it has.
 */
export function countTrackPoints(db: WingLogDb, flightId: number): number {
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(trackPoint)
      .where(eq(trackPoint.flightId, flightId))
      .get()?.n ?? 0
  )
}

/**
 * @param db The database.
 * @returns The completed flights that have no track points here yet (their rows came by sync, and their points do not).
 */
export function listCompletedFlightsWithoutTrack(db: WingLogDb): { id: number; uuid: string }[] {
  return db
    .select({ id: flight.id, uuid: flight.uuid })
    .from(flight)
    .where(
      and(
        eq(flight.status, 'completed'),
        isNull(flight.deletedAt),
        notExists(
          db
            .select({ one: sql`1` })
            .from(trackPoint)
            .where(eq(trackPoint.flightId, flight.id))
        )
      )
    )
    .all()
    .flatMap((row) => (row.uuid ? [{ id: row.id, uuid: row.uuid }] : []))
}

/**
 * @param db The database.
 * @returns The uuids of the flights that have recorded track points here, so a twin asks for the tracks that exist and not for every flight.
 */
export function listFlightUuidsWithTrack(db: WingLogDb): string[] {
  return db
    .select({ uuid: flight.uuid })
    .from(flight)
    .where(
      and(
        isNull(flight.deletedAt),
        sql`exists (select 1 from ${trackPoint} where ${trackPoint.flightId} = ${flight.id})`
      )
    )
    .all()
    .flatMap((row) => (row.uuid ? [row.uuid] : []))
}

/** Marks a flight whose track is being brought from another computer in several transactions and is not whole yet. */
const UNFINISHED_PREFIX = 'trackSyncing:'

/**
 * Notes that a flight's track is about to be stored in several transactions, so a stop half way is known and mended (`discardUnfinishedTracks`).
 *
 * @param db The database.
 * @param uuid The flight's uuid.
 */
export function markTrackUnfinished(db: WingLogDb, uuid: string): void {
  db.insert(appSetting)
    .values({ key: UNFINISHED_PREFIX + uuid, value: '1' })
    .onConflictDoNothing()
    .run()
}

/**
 * @param db The database.
 * @param uuid The flight's uuid, whose track has been stored whole.
 */
export function markTrackFinished(db: WingLogDb, uuid: string): void {
  db.delete(appSetting)
    .where(eq(appSetting.key, UNFINISHED_PREFIX + uuid))
    .run()
}

/**
 * Removes the points of any flight whose track was left half stored (the app stopped between chunks), so that it is fetched again whole; a flight
 * with any point counts as having its track.
 *
 * @param db The database.
 * @returns How many flights were mended.
 */
export function discardUnfinishedTracks(db: WingLogDb): number {
  const unfinished = db
    .select({ key: appSetting.key })
    .from(appSetting)
    .where(like(appSetting.key, `${UNFINISHED_PREFIX}%`))
    .all()
  for (const { key } of unfinished) {
    const uuid = key.slice(UNFINISHED_PREFIX.length)
    const id = db.select({ id: flight.id }).from(flight).where(eq(flight.uuid, uuid)).get()?.id
    if (id !== undefined) db.delete(trackPoint).where(eq(trackPoint.flightId, id)).run()
    db.delete(appSetting).where(eq(appSetting.key, key)).run()
  }
  return unfinished.length
}

/**
 * Stores track points brought from another computer, as one transaction.
 *
 * @param db The database.
 * @param rows The points' fields, already checked, with this computer's flight id.
 */
export function insertTrackPointRows(db: WingLogDb, rows: (typeof trackPoint.$inferInsert)[]): void {
  db.transaction((tx) => {
    for (let i = 0; i < rows.length; i += INSERT_BATCH)
      tx.insert(trackPoint)
        .values(rows.slice(i, i + INSERT_BATCH))
        .run()
  })
}

/** Points per insert statement, under SQLite's limit on variables in one. */
const INSERT_BATCH = 500

/** Persists a resume-cleanup pass's output (winglog-backend's docs/plans/
 *  resume-track-cleanup.md, Phase 2) — marks junk points, and retags points on the far
 *  side of a mid-flight teleport with a new resumeSegment so the map stops joining them
 *  to what came before with a straight line. One transaction so a caller never observes
 *  half the result applied; a no-op write for a result with nothing in either list.
 *
 * @param db The database.
 * @param result The points to exclude and the ones to move to a new segment.
 */
export function applyTrackCleanup(db: WingLogDb, result: TrackCleanupResult): void {
  if (result.exclusions.length === 0 && result.segmentReassignments.length === 0) return
  db.transaction((tx) => {
    for (const { id, reason } of result.exclusions) {
      tx.update(trackPoint).set({ excludedReason: reason }).where(eq(trackPoint.id, id)).run()
    }
    for (const { id, resumeSegment } of result.segmentReassignments) {
      tx.update(trackPoint).set({ resumeSegment }).where(eq(trackPoint.id, id)).run()
    }
  })
}

/**
 * Removes the recorded track of a flight that another computer's row has just deleted: tracks are not synced, so nothing else would. Never
 * a flight that is being recorded.
 *
 * @param db The database.
 * @param uuid The flight.
 */
export function deleteTrackOfDeletedFlight(db: WingLogDb, uuid: string): void {
  const row = db
    .select({ id: flight.id, status: flight.status, deletedAt: flight.deletedAt })
    .from(flight)
    .where(eq(flight.uuid, uuid))
    .get()
  if (!row || row.deletedAt === null || row.status === 'active') return
  db.delete(trackPoint).where(eq(trackPoint.flightId, row.id)).run()
}
