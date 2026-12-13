/**
 * Where the phase machine gets the fixes of the flight's selected approach: the choice held by the ProcedureSelectionStore, the legs from the
 * cached navdata. Asked once a second while tracking, so the answer is kept for a short while.
 */
import { visualApproachRunway } from '@shared/visual-approach'
import type { ProcedureRequest } from '@shared/procedure-selection'
import type { NavdataProvider } from '../navdata/navdata-provider'
import { logger } from '../logging/logger'
import { approachFixesFromLegs } from '../tracking/approach-fixes'
import type { ApproachFix } from '../tracking/approach-step'

/** How long fixes found are kept before the cache is asked again (it may have been refreshed). */
const KEEP_MS = 60_000
/** How long an empty answer is kept: the airport's navdata may still be on its way. */
const KEEP_EMPTY_MS = 15_000

/** What the source needs from the store and the navdata. */
export interface ApproachFixesDeps {
  selection: { approachRequest(flightId: number): ProcedureRequest | null }
  navdata: Pick<NavdataProvider, 'getProcedureWaypoints'>
  now?: () => number
}

/**
 * @param deps The selection store and the navdata cache.
 * @returns A function giving the tracked flight's approach fixes, or null when it has no approach selected or the legs are not known. A visual
 *   approach is null too: its legs are made up from the runway, so it has no real first fix.
 */
export function createApproachFixesSource(
  deps: ApproachFixesDeps
): (flightId: number) => readonly ApproachFix[] | null {
  const now = deps.now ?? Date.now
  let kept: { key: string; fixes: readonly ApproachFix[] | null; atMs: number } | null = null
  return (flightId) => {
    const request = deps.selection.approachRequest(flightId)
    if (!request || visualApproachRunway(request.identifier) !== null) return null
    const key = `${flightId}|${request.icao}|${request.identifier}|${request.transition ?? ''}`
    const at = now()
    if (kept?.key === key && at - kept.atMs < (kept.fixes ? KEEP_MS : KEEP_EMPTY_MS)) return kept.fixes
    let fixes: ApproachFix[] = []
    try {
      fixes = approachFixesFromLegs(
        deps.navdata.getProcedureWaypoints(
          request.icao,
          'approach',
          request.identifier,
          request.runway,
          request.transition
        )
      )
    } catch (error) {
      // A failed read must not cost a tick every second: it counts as unknown legs and is asked again in 15 s.
      logger.warn('[approach] reading the approach legs failed:', error)
    }
    kept = { key, fixes: fixes.length > 0 ? fixes : null, atMs: at }
    return kept.fixes
  }
}
