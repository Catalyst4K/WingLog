/**
 * Renderer-only display helpers for the landing score, split out of
 * LandingScoreBreakdownDialog.tsx so that file stays components-only (react-refresh/only-export-components; the same reason
 * LandingBadge.tsx doesn't export its own threshold constants).
 */

import type { TFunction } from 'i18next'
import type { LandingDistanceUnit, LandingScoreCategoryKey } from '@shared/ipc'
import { formatRunwayDistance } from './units'
import { formatNumber } from './app-locale'

/** A category below this (0-100) reads as a real drag on the score, not just short of
 *  perfect — same boundary LandingScoreBadge uses for its own "fair" band, so the warning
 *  icon and the badge's colour band agree about what counts as bad. */
export const BAD_CATEGORY_THRESHOLD = 50

/**
 * Whether a category drags the score down (below BAD_CATEGORY_THRESHOLD).
 *
 * @param score The category's 0-100 score, or null.
 * @returns True if it is low enough to flag.
 */
export function isCategoryBad(score: number | null): boolean {
  return score !== null && score < BAD_CATEGORY_THRESHOLD
}

/**
 * A category's own 0-100 contribution, rescaled onto a plain 0-10 rating (a score of 89 reads as "9/10"). This
 * intentionally drops each category's weight in the overall formula (verticalSpeed counts for more than crab there):
 * showing each row's weighted contribution was more confusing than useful, so this favours the simpler reading over
 * formula-accuracy for this one display. The overall 0-100 score is still the
 * correctly-weighted number.
 *
 * @param score The category's 0-100 score.
 * @returns The 0-10 rating.
 */
export function categoryScoreOutOf10(score: number): number {
  return Math.round(score / 10)
}

/**
 * A category's rating as shown in the breakdown.
 *
 * @param t The translator.
 * @param score The category's 0-100 score, or null.
 * @returns The rating out of 10, or the word for none.
 */
export function formatCategoryScore(t: TFunction, score: number | null): string {
  return score === null ? t('landingScoreBreakdown.notAvailable') : String(categoryScoreOutOf10(score))
}

/**
 * "What would a perfect value look like on this flight": real per-flight numbers where that's meaningful, not a generic
 * description. centrelineOffset's tolerance comes from this runway's width, and distanceFromAimingPoint's from this runway's
 * touchdown-zone marking extent (touchdownZonePairCountForLengthM pairs of TOUCHDOWN_ZONE_PAIR_SPACING_M). Both need a runway
 * match; `ideal`/`tolerance` are null exactly when the category has no runway match to compute them from.
 *
 * @param t The translator.
 * @param key The category.
 * @param ideal Its ideal value, or null.
 * @param tolerance Its tolerance, or null.
 * @param unit The distance unit to show.
 * @param toleranceShort The short-side tolerance, for the aiming point.
 * @param toleranceLong The long-side tolerance, for the aiming point.
 * @returns The description.
 */
export function describeCategoryTolerance(
  t: TFunction,
  key: LandingScoreCategoryKey,
  ideal: number | null,
  tolerance: number | null,
  unit: LandingDistanceUnit,
  toleranceShort: number | null = null,
  toleranceLong: number | null = null
): string {
  if (ideal === null || tolerance === null) return t('landingScoreBreakdown.tolerance.noRunway')
  switch (key) {
    case 'verticalSpeed':
      // Symmetric around the sweet spot (landing-score.ts), but the tolerance is wide enough that the "below" zero point falls at
      // or under 0 fpm, which is unreachable since fpm can't go negative. Deliberate: touching down softer than the sweet spot is
      // barely penalized, only firmer-than-ideal actually fails.
      return t('landingScoreBreakdown.tolerance.verticalSpeed', {
        ideal: formatNumber(Math.round(ideal)),
        zero: formatNumber(Math.round(ideal + tolerance))
      })
    case 'gForce':
      return t('landingScoreBreakdown.tolerance.gForce', {
        ideal: formatNumber(ideal, 1),
        low: formatNumber(ideal - tolerance, 1),
        high: formatNumber(ideal + tolerance, 1)
      })
    case 'pitch': {
      // `ideal` here is landing-score.ts's PITCH_IDEAL_DEG in the SimVar's own sign convention (negative = nose-up; see
      // formatPitchDeg in units.ts). Negating it for display reads as a pilot would say it (a positive "4° nose-up"). The ±
      // tolerance band is symmetric around ideal, so the flip doesn't affect it.
      const displayIdeal = -ideal
      return t('landingScoreBreakdown.tolerance.pitch', {
        ideal: displayIdeal,
        low: displayIdeal - tolerance,
        high: displayIdeal + tolerance
      })
    }
    case 'bank':
      return t('landingScoreBreakdown.tolerance.bank', { ideal, tolerance })
    case 'crab':
      return t('landingScoreBreakdown.tolerance.crab', { ideal, tolerance })
    case 'distanceFromAimingPoint':
      // A stepped scale (piano-key bands) made some scores impossible to land on, so this uses the same tapered logic as every
      // other category, with asymmetric tolerances: the aiming point isn't symmetric between the runway's two hard limits, so a
      // single ± tolerance read as too lenient toward the threshold or too harsh toward the far marker. toleranceShort and
      // toleranceLong are null together with `tolerance` above, so this case is only reached with both real.
      return t('landingScoreBreakdown.tolerance.aimingPoint', {
        short: formatRunwayDistance(toleranceShort ?? 0, unit),
        long: formatRunwayDistance(toleranceLong ?? 0, unit)
      })
    case 'centrelineOffset':
      return t('landingScoreBreakdown.tolerance.centreline', {
        distance: formatRunwayDistance(tolerance, unit)
      })
  }
}
