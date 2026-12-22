/**
 * Works landing scores out and keeps them on the rows. Only the sim PC does this (it has the sim's runways): at capture, after a
 * displaced-threshold correction, and whenever `rescoreLandings` finds a stored score that no longer matches what it was made from.
 * Every device, the sim PC included, shows the kept score. See docs/plans/landing-score-on-row.md.
 */

import { and, eq, isNull } from 'drizzle-orm'
import type { Landing } from '@shared/ipc'
import { LANDING_SCORE_VERSION } from '@shared/landing-score'
import { getWakeCategory } from '../aircraft-lookup/icao-types'
import { logger } from '../logging/logger'
import type { WingLogDb } from './client'
import { keptScoreVersion, parseKeptScore, serialiseKeptScore } from './kept-landing-score'
import { runwayForLanding } from './landing-runway'
import { resolveLandingScore } from './landing-score-resolver'
import { aircraft, flight, landing } from './schema'
import { nextStamp } from './stamp'

/** What a landing's score needs from its flight. */
export interface ScoringFlight {
  /** Stands in for the airport of a landing recorded before landings kept their own. */
  arrIcao: string
  /** The fleet aircraft's type, or the sim's for a flight with no fleet aircraft. */
  icaoType: string | null
}

/** The columns a `ScoringFlight` is read from, joined with the flight's aircraft. */
const FLIGHT_COLUMNS = {
  arrIcao: flight.arrIcao,
  aircraftId: flight.aircraftId,
  simIcaoType: flight.simIcaoType,
  aircraftIcaoType: aircraft.icaoType
}

/**
 * @param row The flight's columns.
 * @returns What a score needs from them.
 */
function toScoringFlight(row: {
  arrIcao: string
  aircraftId: number | null
  simIcaoType: string | null
  aircraftIcaoType: string | null
}): ScoringFlight {
  return { arrIcao: row.arrIcao, icaoType: row.aircraftId === null ? row.simIcaoType : row.aircraftIcaoType }
}

/**
 * @param db The database.
 * @param flightId The flight.
 * @returns What its landings' scores need, or null when there is no such flight.
 */
export function scoringFlight(db: WingLogDb, flightId: number): ScoringFlight | null {
  const row = db
    .select(FLIGHT_COLUMNS)
    .from(flight)
    .leftJoin(aircraft, eq(flight.aircraftId, aircraft.id))
    .where(eq(flight.id, flightId))
    .get()
  return row ? toScoringFlight(row) : null
}

/**
 * The score text one landing should keep.
 *
 * @param db The database, for the sim's cached runways.
 * @param record The landing as it is stored, or about to be.
 * @param context Its flight.
 * @param previousJson What the row keeps now.
 * @returns The new text, or null to leave the row as it is: a newer version's score, or scoring failed.
 */
export function scoreToKeep(
  db: WingLogDb,
  record: Omit<Landing, 'id'>,
  context: ScoringFlight,
  previousJson: string | null
): string | null {
  if ((keptScoreVersion(previousJson) ?? 0) > LANDING_SCORE_VERSION) return null
  // A landing is a record that must be stored whatever happens to its score, so a failure here only leaves it unscored.
  try {
    const icao = record.icao ?? context.arrIcao
    const runway = runwayForLanding(db, record, icao, parseKeptScore(previousJson)?.runway ?? null)
    const wakeCategory = context.icaoType ? getWakeCategory(context.icaoType) : null
    return serialiseKeptScore({
      version: LANDING_SCORE_VERSION,
      result: resolveLandingScore(record, runway, wakeCategory),
      wakeCategory,
      runway
    })
  } catch (error) {
    logger.warn(`[score] could not score a landing of flight ${record.flightId}: ${String(error)}`)
    return null
  }
}

/**
 * Works every live landing's score out again and writes those that differ, in one transaction: ones never scored, scored by an older
 * version, or whose aircraft, flight or runway has changed since. A written row gets a new `updatedAt`, so it is synced. Deleted
 * landings and flights are left alone.
 *
 * @param db The database.
 * @returns How many rows were written.
 */
export function rescoreLandings(db: WingLogDb): number {
  const rows = db
    .select({ landing, ...FLIGHT_COLUMNS })
    .from(landing)
    .innerJoin(flight, eq(landing.flightId, flight.id))
    .leftJoin(aircraft, eq(flight.aircraftId, aircraft.id))
    .where(and(isNull(landing.deletedAt), isNull(flight.deletedAt)))
    .all()
  const changed = rows.flatMap((row) => {
    const scoreJson = scoreToKeep(db, row.landing, toScoringFlight(row), row.landing.scoreJson)
    return scoreJson === null || scoreJson === row.landing.scoreJson
      ? []
      : [{ id: row.landing.id, scoreJson }]
  })
  if (changed.length === 0) return 0
  db.transaction((tx) => {
    for (const { id, scoreJson } of changed) {
      tx.update(landing)
        .set({ scoreJson, updatedAt: nextStamp(landing.updatedAt) })
        .where(eq(landing.id, id))
        .run()
    }
  })
  return changed.length
}

/**
 * The function the app calls after anything that can change a score. A client gets one that does nothing: it never works a score out.
 *
 * @param db The database.
 * @param options Whether this computer is the sim PC, and what to tell after rows were written.
 * @param options.isSimPc True on the sim PC (run mode `host`).
 * @param options.onScored Called after at least one row was written, to sync it and have the window read again.
 * @returns The function.
 */
export function landingRescorer(
  db: WingLogDb,
  { isSimPc, onScored }: { isSimPc: boolean; onScored: () => void }
): () => void {
  if (!isSimPc) return () => {}
  return () => {
    // Runs after writes that have already succeeded (a saved aircraft, a finished sync), so it must not fail them.
    try {
      const count = rescoreLandings(db)
      if (count === 0) return
      logger.info(`[score] ${count} landing score(s) worked out`)
      onScored()
    } catch (error) {
      logger.warn(`[score] rescoring landings failed: ${String(error)}`)
    }
  }
}
