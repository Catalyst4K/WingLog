/**
 * Scores one landing: its measurements, its runway and its aircraft's wake category, run through the shared scoring maths
 * (src/shared/landing-score.ts). Also the Logbook's one score per flight, read from what each landing keeps.
 */
import type { Landing, LandingScoreCategory, LandingScoreResult, LandingScoreSummary } from '@shared/ipc'
import {
  classifyLanding,
  computeLandingScore,
  deriveLandingThresholds,
  LANDING_SCORE_CATEGORY_KEYS,
  type LandingScoreBreakdown,
  type LandingScoreInputs,
  type WakeCategory
} from '@shared/landing-score'
import { FALLBACK_LATERAL_TOLERANCE_M } from '../airports/runway-lookup'
import type { WingLogDb } from './client'
import { listCompletedFlights } from './flight-repo'
import { parseKeptScore, type ScoringRunway } from './kept-landing-score'
import { listLiveLandings, type StoredLanding } from './landing-repo'

/**
 * The breakdown as the categories the breakdown popup lists.
 *
 * @param breakdown The score's breakdown.
 * @returns One entry per category, in the landing card's order.
 */
function toCategories(breakdown: LandingScoreBreakdown): LandingScoreCategory[] {
  return LANDING_SCORE_CATEGORY_KEYS.map((key) => {
    const detail = breakdown.details[key]
    return {
      key,
      score: breakdown.inputs[key],
      ideal: detail?.ideal ?? null,
      tolerance: detail?.tolerance ?? null,
      toleranceShort: detail?.toleranceShort ?? null,
      toleranceLong: detail?.toleranceLong ?? null,
      dangerousPenalty: breakdown.dangerPenalties[key] ?? 0
    }
  })
}

/**
 * Assembles a landing's context (the aircraft's wake category, and its runway for the aiming-point and centreline inputs) into
 * computeLandingScore's inputs, and pairs that with the firm/hard classification: see landing-score.ts and docs/decisions.md for the
 * design this implements. An unknown wake category (an unrecognised type, or an aircraft since deleted) scores against the M baseline.
 *
 * @param landingRecord The landing.
 * @param runway The runway it is judged against, or null.
 * @param category The aircraft's wake category, or null.
 * @returns The score (floored at 0), firm or hard, and the categories.
 */
export function resolveLandingScore(
  landingRecord: Omit<Landing, 'id'>,
  runway: ScoringRunway | null,
  category: WakeCategory | null
): LandingScoreResult {
  const aimingPointToleranceM = runway?.aimingPointDistanceM ?? null
  const centrelineToleranceM = runway
    ? runway.widthM !== null
      ? runway.widthM / 2
      : FALLBACK_LATERAL_TOLERANCE_M
    : null

  const inputs: LandingScoreInputs = {
    category,
    verticalSpeedMs: landingRecord.verticalSpeedMs,
    gForce: landingRecord.gForce,
    pitchDeg: landingRecord.pitchDeg,
    bankDeg: landingRecord.bankDeg,
    crabDeg: landingRecord.crabDeg,
    distanceFromAimingPointM:
      landingRecord.distanceFromThresholdM !== null && aimingPointToleranceM !== null
        ? landingRecord.distanceFromThresholdM - aimingPointToleranceM
        : null,
    runwayLengthM: landingRecord.distanceFromThresholdM !== null ? (runway?.lengthM ?? null) : null,
    aimingPointDistanceM: landingRecord.distanceFromThresholdM !== null ? aimingPointToleranceM : null,
    centrelineOffsetM: landingRecord.centrelineOffsetM,
    centrelineToleranceM: landingRecord.centrelineOffsetM !== null ? centrelineToleranceM : null
  }

  const breakdown = computeLandingScore(inputs)
  const severity = classifyLanding(landingRecord.verticalSpeedMs, deriveLandingThresholds(category))
  // breakdown.overall can be negative once one or more dangerous-exceedance deductions apply
  // floored here, once, for every consumer of the display-facing score (
  // "the overall score floors at 0 for display even though the math can go negative
  // internally").
  return {
    score: Math.max(0, breakdown.overall),
    severity,
    categories: toCategories(breakdown)
  }
}

/**
 * Logbook's list-view score column (docs/plans/landing-scoring.md's "Logbook UI" section): one summary per completed flight that has a
 * landing; a CSV-imported flight or one tracked before landing capture simply isn't in the result, so the list shows "—" for those.
 *
 * The score is the *final* touchdown's kept one (winglog-backend's docs/plans/multiple-landings.md), null while the sim PC has not worked
 * it out, with `landingCount` alongside it so the list can show a "×3" badge without a second round trip.
 *
 * @param db The database.
 * @returns One summary per completed flight that has a landing.
 */
export function getLandingScoresForCompletedFlights(db: WingLogDb): LandingScoreSummary[] {
  // One query for every landing, grouped here, rather than one query per flight.
  const landingsByFlight = new Map<number, StoredLanding[]>()
  for (const l of listLiveLandings(db)) {
    const list = landingsByFlight.get(l.flightId)
    if (list) list.push(l)
    else landingsByFlight.set(l.flightId, [l])
  }

  return listCompletedFlights(db).flatMap((f) => {
    const landings = landingsByFlight.get(f.id)
    if (!landings) return []
    const final = parseKeptScore(landings[landings.length - 1].scoreJson)
    return [{ flightId: f.id, score: final?.result.score ?? null, landingCount: landings.length }]
  })
}
