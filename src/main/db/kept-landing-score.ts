/**
 * The score a landing keeps on its row (`landing.score_json`): the result, the runway figures and wake category it was worked out with,
 * and its version. Written and read here only. The text also arrives by sync, so it is outside data: it is parsed field by field, and what
 * cannot be read counts as not scored. See docs/plans/landing-score-on-row.md.
 */

import type { LandingRunway, LandingScoreCategory, LandingScoreResult, LandingSeverity } from '@shared/ipc'
import { LANDING_SCORE_CATEGORY_KEYS, type WakeCategory } from '@shared/landing-score'
import { toLandingRunway, type RunwayEnd } from '../airports/runway-lookup'

/** Longest score text another device's row may bring, in characters. A real one is about 1,200. */
export const MAX_SCORE_JSON_CHARS = 16 * 1024

/** The figures of the runway a score was worked out with. Any of them may be unknown, and the score still uses the rest. */
export type ScoringRunway = Pick<
  RunwayEnd,
  'source' | 'ident' | 'lengthM' | 'widthM' | 'displacedThresholdM' | 'aimingPointDistanceM'
>

/** A landing's score as kept on its row. */
export interface KeptLandingScore {
  /** LANDING_SCORE_VERSION when it was worked out. */
  version: number
  result: LandingScoreResult
  wakeCategory: WakeCategory | null
  runway: ScoringRunway | null
}

const SEVERITIES: readonly LandingSeverity[] = ['none', 'firm', 'hard']
const WAKE_CATEGORIES: readonly WakeCategory[] = ['L', 'M', 'H', 'J']

/**
 * The text to keep on the row. The same score always gives the same text, so an unchanged one is not written again.
 *
 * @param kept The score.
 * @returns Its JSON.
 */
export function serialiseKeptScore(kept: KeptLandingScore): string {
  const { runway, result } = kept
  return JSON.stringify({
    v: kept.version,
    score: result.score,
    severity: result.severity,
    wakeCategory: kept.wakeCategory,
    runway: runway && {
      source: runway.source,
      ident: runway.ident,
      lengthM: runway.lengthM,
      widthM: runway.widthM,
      displacedThresholdM: runway.displacedThresholdM,
      aimingPointDistanceM: runway.aimingPointDistanceM
    },
    categories: result.categories
  })
}

/**
 * @param raw Anything.
 * @returns It as an object, or null when it is not one.
 */
function asRecord(raw: unknown): Record<string, unknown> | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null
}

/**
 * @param raw Anything.
 * @returns It when it is a finite number, or null.
 */
function numberOrNull(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

/**
 * @param json The stored text.
 * @returns The parsed object, or null when there is none or it is not one.
 */
function parseObject(json: string | null): Record<string, unknown> | null {
  if (!json || json.length > MAX_SCORE_JSON_CHARS) return null
  try {
    return asRecord(JSON.parse(json))
  } catch {
    return null
  }
}

/**
 * The version of a stored score, read on its own: a newer version's may have a shape this build cannot read, and must still be left alone.
 *
 * @param json The stored text.
 * @returns The version, or null when there is none.
 */
export function keptScoreVersion(json: string | null): number | null {
  return numberOrNull(parseObject(json)?.v)
}

/**
 * @param raw The stored categories.
 * @returns The ones this build knows, in the stored order.
 */
function parseCategories(raw: unknown): LandingScoreCategory[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    const record = asRecord(entry)
    const key = LANDING_SCORE_CATEGORY_KEYS.find((known) => known === record?.key)
    if (!record || !key) return []
    return [
      {
        key,
        score: numberOrNull(record.score),
        ideal: numberOrNull(record.ideal),
        tolerance: numberOrNull(record.tolerance),
        toleranceShort: numberOrNull(record.toleranceShort),
        toleranceLong: numberOrNull(record.toleranceLong),
        dangerousPenalty: numberOrNull(record.dangerousPenalty) ?? 0
      }
    ]
  })
}

/**
 * @param raw The stored runway.
 * @returns The runway, or null when there is none or it cannot be read.
 */
function parseRunway(raw: unknown): ScoringRunway | null {
  const record = asRecord(raw)
  const displacedThresholdM = numberOrNull(record?.displacedThresholdM)
  if (!record || displacedThresholdM === null || typeof record.ident !== 'string') return null
  if (record.source !== 'database' && record.source !== 'sim') return null
  return {
    source: record.source,
    ident: record.ident,
    lengthM: numberOrNull(record.lengthM),
    widthM: numberOrNull(record.widthM),
    displacedThresholdM,
    aimingPointDistanceM: numberOrNull(record.aimingPointDistanceM)
  }
}

/**
 * @param json The stored text.
 * @returns The kept score, or null when the landing has none that can be read.
 */
export function parseKeptScore(json: string | null): KeptLandingScore | null {
  const record = parseObject(json)
  const version = numberOrNull(record?.v)
  const score = numberOrNull(record?.score)
  if (!record || version === null || score === null) return null
  return {
    version,
    result: {
      score,
      severity: SEVERITIES.find((known) => known === record.severity) ?? 'none',
      categories: parseCategories(record.categories)
    },
    wakeCategory: WAKE_CATEGORIES.find((known) => known === record.wakeCategory) ?? null,
    runway: parseRunway(record.runway)
  }
}

/**
 * What the screens are sent for a stored landing: its kept score and the runway the touchdown diagram draws.
 *
 * @param json The stored text.
 * @returns Both null until the sim PC has worked the score out; the runway also null when its figures are incomplete.
 */
export function readLandingScore(json: string | null): {
  score: LandingScoreResult | null
  runway: LandingRunway | null
} {
  const kept = parseKeptScore(json)
  return { score: kept?.result ?? null, runway: toLandingRunway(kept?.runway ?? null) }
}
