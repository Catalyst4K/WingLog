/** Translates airline references and keeps assignments whose airline has yet to arrive. */
import { and, eq, like, sql } from 'drizzle-orm'
import { getAirlineIdByUuid, getAirlineUuidById } from '../db/airline-repo'
import type { WingLogDb } from '../db/client'
import { normaliseFieldTimes, type FieldTimes } from '../db/field-merge'
import { fieldUnits } from '../db/field-units'
import { mergeUpsert, type MergeOutcome } from '../db/merge-upsert'
import { aircraft, appSetting, flight } from '../db/schema'
import { deleteSetting, getSetting, setSetting } from '../db/settings-repo'
import { isoSendTime } from '../db/sync-rows'

const PREFIX = 'pendingAirline:'
const tables = { aircraft, flight }
type Table = keyof typeof tables
interface Pending {
  airlineUuid: string
  time: string
}
interface ReferenceFields {
  airlineId?: number | null
  fieldTimes: unknown
}

function localTime(
  kind: Table,
  row: { airlineId: number | null; fieldTimes: string | null; updatedAt: string | null }
): string {
  if (row.updatedAt === null) return ''
  const at = isoSendTime(row.updatedAt)
  if (row.fieldTimes === null && row.airlineId !== null) return at
  return normaliseFieldTimes(row.fieldTimes, fieldUnits(tables[kind], kind), at).airlineId ?? ''
}

function pendingReference(db: WingLogDb, key: string): Pending | undefined {
  const raw = getSetting(db, key)
  return raw === undefined ? undefined : (JSON.parse(raw) as Pending)
}

/**
 * @param db Local database.
 * @param kind The child table.
 * @param row The stored child row.
 * @param times Its normalized field times.
 * @returns A wire UUID (including a pending assignment) and its field time.
 */
export function airlineReference(
  db: WingLogDb,
  kind: Table,
  row: { uuid: string | null; updatedAt: string | null; fieldTimes: string | null; airlineId: number | null },
  times: FieldTimes | undefined
): { airlineUuid: string | null; fieldTimes: FieldTimes | undefined } {
  const pending = pendingReference(db, `${PREFIX}${kind}:${row.uuid}`)
  if (pending && pending.time > localTime(kind, row)) {
    return { airlineUuid: pending.airlineUuid, fieldTimes: { ...times, airlineId: pending.time } }
  }
  return {
    airlineUuid: row.airlineId === null ? null : (getAirlineUuidById(db, row.airlineId) ?? null),
    fieldTimes: times
  }
}

/**
 * Merges a child and its airline reference in the same transaction.
 * @param db Local database.
 * @param kind The child table.
 * @param uuid The child's resolved UUID.
 * @param data The incoming row.
 * @param updatedAt The checked incoming row time.
 * @param apply Merges the child with the resolved reference, if available.
 * @returns The child merge result.
 */
export function writeAirlineReference(
  db: WingLogDb,
  kind: Table,
  uuid: string,
  data: Record<string, unknown>,
  updatedAt: string,
  apply: (tx: WingLogDb, fields: ReferenceFields) => MergeOutcome
): MergeOutcome {
  const target = tables[kind]
  const reference = data.airlineUuid
  if (
    reference !== null &&
    (typeof reference !== 'string' || reference.length === 0 || reference.length > 128)
  ) {
    return apply(db, { fieldTimes: data.fieldTimes })
  }
  const key = `${PREFIX}${kind}:${uuid}`
  const times = normaliseFieldTimes(data.fieldTimes, fieldUnits(target, kind), updatedAt)
  const time = times.airlineId ?? updatedAt
  return db.transaction((tx) => {
    const id = reference === null ? null : getAirlineIdByUuid(tx, reference)
    if (id !== undefined) {
      const result = apply(tx, { airlineId: id, fieldTimes: data.fieldTimes })
      const pending = pendingReference(tx, key)
      const saved = tx.select().from(target).where(eq(target.uuid, uuid)).get()
      if (pending && saved && localTime(kind, saved) >= pending.time) deleteSetting(tx, key)
      return result
    }
    const local = tx.select().from(target).where(eq(target.uuid, uuid)).get()
    const pending = pendingReference(tx, key)
    if ((!local || time > localTime(kind, local)) && (!pending || time > pending.time)) {
      setSetting(tx, key, JSON.stringify({ airlineUuid: reference, time }))
    }
    delete times.airlineId
    return apply(tx, { fieldTimes: data.fieldTimes == null ? data.fieldTimes : times })
  })
}

/**
 * Applies assignments waiting for this airline, respecting any newer local edits.
 * @param db Local database or the airline write transaction.
 * @param airlineUuid The airline just received.
 */
export function resolveAirlineReferences(db: WingLogDb, airlineUuid: string): void {
  const airlineId = getAirlineIdByUuid(db, airlineUuid)
  if (airlineId === undefined) return
  const pending = db
    .select()
    .from(appSetting)
    .where(
      and(
        like(appSetting.key, PREFIX + '%'),
        sql`(case when json_valid(${appSetting.value}) then json_extract(${appSetting.value}, '$.airlineUuid') end) = ${airlineUuid}`
      )
    )
    .all()
  for (const entry of pending) {
    const reference = JSON.parse(entry.value) as Pending
    const separator = entry.key.indexOf(':', PREFIX.length)
    const kind = entry.key.slice(PREFIX.length, separator)
    const uuid = entry.key.slice(separator + 1)
    if (kind !== 'aircraft' && kind !== 'flight') continue
    const target = tables[kind]
    const child = db.select().from(target).where(eq(target.uuid, uuid)).get()
    if (child && reference.time > localTime(kind, child)) {
      mergeUpsert(db, target, {
        uuid,
        airlineId,
        updatedAt: reference.time,
        fieldTimes: { airlineId: reference.time }
      })
    }
    deleteSetting(db, entry.key)
  }
}
