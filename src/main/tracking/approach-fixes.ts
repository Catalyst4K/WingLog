/**
 * The fixes of a selected approach, for the approach phase's first rule: Approach starts when the aircraft passes the approach's first fix
 * (winglog-backend's docs/plans/approach-phase.md, step 7). Pure: the legs come in, the fixes go out.
 */
import { isPlacedPosition } from '@shared/geo'
import type { NavdataLeg } from '@shared/ipc'
import type { ApproachFix } from './approach-step'

/**
 * @param legs An approach's legs in flying order, the selected transition's first (what `getProcedureWaypoints` gives).
 * @returns The legs that name a fix at a real position, in order, one after another without repeats. A leg with no fix of its own (a heading or
 *   course-to-altitude leg) or one at a loading position is left out. Empty when the legs are unknown.
 */
export function approachFixesFromLegs(legs: readonly NavdataLeg[]): ApproachFix[] {
  const fixes: ApproachFix[] = []
  for (const leg of legs) {
    if (!leg.fixIdent || !isPlacedPosition(leg.fixLatitude, leg.fixLongitude)) continue
    if (fixes[fixes.length - 1]?.ident === leg.fixIdent) continue
    fixes.push({ ident: leg.fixIdent, lat: leg.fixLatitude, lon: leg.fixLongitude })
  }
  return fixes
}
