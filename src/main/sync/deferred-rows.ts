/**
 * Keeping and trying again a peer's rows that were refused only because their time is more than a day ahead of this computer's clock
 * (winglog-backend's docs/plans/security-audit-v2.md, step 23). The check itself stays (audit M2: a far-future time would win every
 * conflict), but the cursor moves past every row of a page, so a row refused for a clock that is slow here would never come again. It is kept
 * instead, and applied the same way once this computer's clock has caught up, at the next sync with that peer.
 */

import type { WingLogDb } from '../db/client'
import { dropDeferredRow, isTooFarAhead, listDeferredRows } from '../db/sync-deferred-repo'
import { markOrigin } from '../db/sync-change-repo'
import type { SyncRow, SyncTable } from '../backend/sync-client'
import { applyPulledRow, linkPulledReplacements, logSyncEvent, type ApplyResult } from './sync-engine'

/** How the sim PC names a twin among its peers (`twinOrigin`). */
export const TWIN_PEER_PREFIX = 'twin:'

/**
 * Applies the rows kept for a peer and table whose time is no longer ahead of this computer's clock, as any pulled row is, and
 * forgets each one tried. A row still ahead stays kept, unless its time is now more than a month ahead (the clock was set back, or the row's
 * time was never near it): that one is dropped.
 *
 * @param db The database.
 * @param dbPath The database file's path, which says where sync-conflicts.log goes.
 * @param peer Who the rows came from.
 * @param table The table.
 * @returns How many were applied.
 */
export function retryDeferredRows(db: WingLogDb, dbPath: string, peer: string, table: SyncTable): number {
  let applied = 0
  const tried: { row: SyncRow; applied: boolean }[] = []
  const now = Date.now()
  for (const row of listDeferredRows(db, peer, table)) {
    if (isTooFarAhead(row.updatedAt, now)) {
      dropDeferredRow(db, peer, table, row.uuid)
      logSyncEvent(dbPath, {
        direction: 'pull',
        table,
        uuid: row.uuid,
        reason: "its time is more than a month ahead of this computer's clock: no longer kept"
      })
      continue
    }
    const pushedByTwin = peer.startsWith(TWIN_PEER_PREFIX)
    const outcome: ApplyResult = applyPulledRow(db, table, row, { pushedByTwin })
    if (!outcome.ok && outcome.isAheadOfClock) continue
    dropDeferredRow(db, peer, table, row.uuid)
    if (!outcome.ok) {
      logSyncEvent(dbPath, { direction: 'pull', table, uuid: row.uuid, reason: outcome.error })
      continue
    }
    tried.push({ row, applied: outcome.applied })
    if (outcome.applied) {
      applied++
      if (!outcome.keptLocal) markOrigin(db, table, outcome.uuid, peer)
    }
  }
  if (table === 'aircraft' && tried.length > 0) linkPulledReplacements(db, tried)
  return applied
}
