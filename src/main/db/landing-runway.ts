/** Which runway a stored landing is scored against: the same source it was measured against. */

import { findRunwayEndByIdent, runwayEndsFromNavdata } from '../airports/runway-lookup'
import type { WingLogDb } from './client'
import type { ScoringRunway } from './kept-landing-score'
import { listCachedRunways } from './navdata-repo'

/**
 * A stored landing's runway, from the source it was measured against, so the score and the touchdown diagram judge the same runway
 * the offset was measured to. A sim runway that is no longer cached here (a reinstalled PC, another sim PC) comes from the figures its
 * score already kept, so a score made against the sim's runway is never replaced by one made against the airport database. A landing from
 * before the source was stored, or with neither of those, reads the airport database.
 *
 * @param db The database, for the sim's cached runways.
 * @param landing The landing's runway ident and source.
 * @param icao The airport it was at.
 * @param kept The runway its current score was worked out with, if any.
 * @returns The runway, or null when the landing has none or none is known.
 */
export function runwayForLanding(
  db: WingLogDb,
  landing: { runwayIdent: string | null; runwaySource: 'database' | 'sim' | null },
  icao: string,
  kept: ScoringRunway | null = null
): ScoringRunway | null {
  if (!landing.runwayIdent) return null
  if (landing.runwaySource === 'sim') {
    const fromSim = runwayEndsFromNavdata(icao, listCachedRunways(db, icao)).find(
      (end) => end.ident === landing.runwayIdent
    )
    if (fromSim) return fromSim
    if (kept?.source === 'sim' && kept.ident === landing.runwayIdent) return kept
  }
  return findRunwayEndByIdent(icao, landing.runwayIdent)
}
