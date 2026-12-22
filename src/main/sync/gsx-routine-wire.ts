/** Wire validation for GSX routines and the pilot's hidden built-ins. */
import type { WingLogDb } from '../db/client'
import type { SyncRow } from '../backend/sync-client'
import type { gsxRoutine } from '../db/schema'
import type { ApplyResult } from './sync-engine'
import { upsertGsxRoutineByUuid } from '../db/gsx-routine-repo'
import type { WholeRowChoice } from '../db/sync-rows'
import { BUILT_IN_ROUTINES, checkRoutine } from '@shared/gsx-routines'

/**
 * @param row The stored GSX routine.
 * @returns Its wire row.
 */
export function serializeGsxRoutine(row: typeof gsxRoutine.$inferSelect): SyncRow {
  return {
    uuid: row.uuid,
    updatedAt: row.updatedAt,
    data: JSON.stringify({ kind: row.kind, data: row.data, deletedAt: row.deletedAt })
  }
}

/**
 * Applies one pulled GSX routine row. External data, so it is checked as a routine is checked when the pilot saves one: a row that is not
 * a valid routine, or whose key is not the routine's own id, is refused and never run.
 *
 * @param db The database.
 * @param row The pulled row.
 * @param data The parsed routine fields.
 * @returns Whether it applied, or the reason it didn't.
 */
export function applyGsxRoutine(
  db: WingLogDb,
  row: SyncRow,
  data: Record<string, unknown> | null
): ApplyResult {
  if (!data || (data.kind !== 'routine' && data.kind !== 'hidden') || typeof data.data !== 'string') {
    return { ok: false, error: 'malformed gsxRoutine data' }
  }
  const deletedAt = data.deletedAt ?? null
  if (deletedAt !== null && (typeof deletedAt !== 'string' || deletedAt.length > 40)) {
    return { ok: false, error: 'malformed gsxRoutine deletedAt' }
  }
  let stored = '{}'
  if (data.kind === 'hidden') {
    if (!BUILT_IN_ROUTINES.some((routine) => `hidden-${routine.id}` === row.uuid)) {
      return { ok: false, error: 'a hidden routine that is not a built-in' }
    }
  } else if (deletedAt === null) {
    let parsed: unknown
    try {
      parsed = JSON.parse(data.data)
    } catch {
      return { ok: false, error: 'the routine is not valid JSON' }
    }
    const checked = checkRoutine(parsed)
    if (!checked.ok) return { ok: false, error: `not a valid routine: ${checked.reason}` }
    if (checked.routine.id !== row.uuid) return { ok: false, error: 'the routine id is not the row key' }
    stored = JSON.stringify(checked.routine)
  }
  const choice = upsertGsxRoutineByUuid(db, {
    uuid: row.uuid,
    kind: data.kind,
    data: stored,
    deletedAt,
    updatedAt: row.updatedAt
  })
  return routineOutcome(choice, row.uuid)
}

/**
 * @param choice What was done with the row.
 * @param uuid The row's uuid.
 * @returns How applying it went. A row stamped here is not the sender's, so it is left to be sent back.
 */
function routineOutcome(choice: WholeRowChoice, uuid: string): ApplyResult {
  const isStamped = choice === 'stampTheirs' || choice === 'stampMine'
  return { ok: true, applied: choice !== 'keep', uuid, ...(isStamped ? { keptLocal: true } : {}) }
}
