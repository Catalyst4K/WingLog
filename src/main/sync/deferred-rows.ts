/**
 * Keeping and trying again a peer's rows that could not be taken yet: its time is more than a day ahead of this computer's clock
 * (winglog-backend's docs/plans/security-audit-v2.md, step 23), or what it belongs to has not arrived. The time check itself stays (audit M2:
 * a far-future time would win every conflict), but the cursor moves past every row of a page, so a row refused here would never come again. It
 * is kept instead, and applied the same way at a later sync with that peer.
 */

import { logSyncEvent } from './conflict-log'
import type { WingLogDb } from '../db/client'
import { dropDeferredRow, isTooFarAhead, listDeferredRows } from '../db/sync-deferred-repo'
import { markOrigin } from '../db/sync-change-repo'
import type { SyncRow, SyncTable } from '../backend/sync-client'
import { applyPulledRow, isRefusedForNow, linkPulledReplacements, type ApplyResult } from './sync-engine'

/** How the sim PC names a twin among its peers (`twinOrigin`). */
export const TWIN_PEER_PREFIX = 'twin:'

/**
 * Records that the change just applied came from a peer, so it is not sent back to it. Not for a row that was merged into one this computer
 * already had under another uuid: the peer has to be sent it, or it never learns the two are the same, and a later change or delete made
 * here never reaches it. Nor for a row that kept something only this computer has (sync-engine.ts's ApplyResult.keptLocal).
 *
 * @param db The database.
 * @param table The table.
 * @param row The row as it came.
 * @param outcome How applying it went: it applied.
 * @param outcome.uuid The uuid it was written under here.
 * @param outcome.keptLocal Whether the row here is not the peer's.
 * @param peer Who it came from.
 */
export function markFromPeer(
  db: WingLogDb,
  table: SyncTable,
  row: SyncRow,
  outcome: { uuid: string; keptLocal?: boolean },
  peer: string
): void {
  if (!outcome.keptLocal && outcome.uuid === row.uuid) markOrigin(db, table, outcome.uuid, peer)
}

/**
 * Applies the rows kept for a peer and table that can now be taken, as any pulled row is, and
 * forgets each one tried. A row still refused for now stays kept, unless its time is now more than a month ahead (the clock was set back, or the row's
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
    if (isRefusedForNow(outcome)) continue
    dropDeferredRow(db, peer, table, row.uuid)
    if (!outcome.ok) {
      logSyncEvent(dbPath, { direction: 'pull', table, uuid: row.uuid, reason: outcome.error })
      continue
    }
    tried.push({ row, applied: outcome.applied })
    if (outcome.applied) {
      applied++
      markFromPeer(db, table, row, outcome, peer)
    }
  }
  if (table === 'aircraft' && tried.length > 0) linkPulledReplacements(db, tried)
  return applied
}
