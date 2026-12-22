/**
 * The merge of two copies of one synced row (winglog-backend docs/plans/flight-458-notes.md, step 5a): each unit (field-units.ts) comes
 * from the copy that changed it later; a unit with no time loses to one with a time; at equal times a filled value beats an empty one, and
 * two different filled values go to the one whose text sorts later (a parent's by its uuid, as each computer numbers its own). That last rule
 * has no "keep mine", so both computers reach the same row from either side and stop sending it to each other. Pure: the database is
 * merge-upsert.ts.
 */

import { mergeGoAroundsJson } from '@shared/go-arounds'
import { LOCAL_REFERENCES, type FieldUnits } from './field-units'

/** When each unit last changed, as ISO times, by unit name. A unit not listed was never timed. */
export type FieldTimes = Record<string, string>

/** A row as its properties. */
export type RowValues = Record<string, unknown>

/**
 * What every computer calls each row a copy belongs to, by the property that holds its local id (`aircraftId`, `airlineId`): an airline's
 * uuid, an aircraft's registration (uuids differ between two computers that each added it).
 */
export type ParentNames = Record<string, string>

export interface CopyOfRow {
  values: RowValues
  times: FieldTimes
  /** Given where known: a parent's local id means nothing on the other computer. */
  parents?: ParentNames
}

export interface MergeResult {
  /** The properties that take a new value here. */
  changes: RowValues
  times: FieldTimes
  /** True when the merged row is not the incoming one, so the other side needs it. */
  differsFromIncoming: boolean
}

/** A UTC time as `toISOString` writes it, with 0 to 3 fractional digits. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/

/**
 * Field times are external data when they come from another computer or the cloud: only known units with a real time are kept, and none may
 * be later than its row's own `updatedAt`, which has been checked. The same clamp on every side, so no computer holds a time another cuts.
 *
 * @param raw The stored or received times: an object, its JSON text, or anything else.
 * @param units The table's units.
 * @param updatedAt The row's time, in `toISOString`'s form.
 * @returns A fresh object of the times that hold.
 */
export function normaliseFieldTimes(raw: unknown, units: FieldUnits, updatedAt: string): FieldTimes {
  const record = asRecord(raw)
  const times: FieldTimes = {}
  if (!record) return times
  for (const unit of Object.keys(units)) {
    if (!Object.hasOwn(record, unit)) continue
    const value = record[unit]
    if (typeof value !== 'string' || !ISO_TIME.test(value)) continue
    const time = Date.parse(value)
    if (!Number.isFinite(time)) continue
    const iso = new Date(time).toISOString()
    times[unit] = iso > updatedAt ? updatedAt : iso
  }
  return times
}

/**
 * @param raw An object, or its JSON text.
 * @returns The object, or null when it is neither.
 */
function asRecord(raw: unknown): Record<string, unknown> | null {
  let parsed = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return null
    }
  }
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null
}

/**
 * For a row from before there were field times: every filled unit counts as changed when the row last changed.
 *
 * @param values The row.
 * @param units The table's units.
 * @param updatedAt The row's time.
 * @returns The times.
 */
export function wholeRowTimes(values: RowValues, units: FieldUnits, updatedAt: string): FieldTimes {
  const times: FieldTimes = {}
  for (const [unit, properties] of Object.entries(units)) {
    if (properties.some((property) => values[property] != null)) times[unit] = updatedAt
  }
  return times
}

/**
 * @param local This computer's copy.
 * @param incoming The other copy. A property it lacks (an older build's row, or one this computer keeps by rule) is left out of the merge.
 * @param units The table's units.
 * @returns What changes here, the merged times, and whether the result differs from the incoming copy.
 */
export function mergeRow(local: CopyOfRow, incoming: CopyOfRow, units: FieldUnits): MergeResult {
  const changes: RowValues = {}
  const times: FieldTimes = {}
  let differsFromIncoming = false
  for (const [unit, all] of Object.entries(units)) {
    const properties = all.filter((property) => incoming.values[property] !== undefined)
    const merged = mergeUnit(unit, properties, local, incoming)
    if (merged.time !== undefined) times[unit] = merged.time
    Object.assign(changes, merged.changes)
    differsFromIncoming ||= merged.differsFromIncoming
  }
  const goArounds = uniteGoArounds(local.values, incoming.values)
  if (goArounds) {
    if (goArounds.merged !== (local.values.goAroundsJson ?? null)) changes.goAroundsJson = goArounds.merged
    if (goArounds.merged !== (incoming.values.goAroundsJson ?? null)) differsFromIncoming = true
  }
  return { changes, times, differsFromIncoming }
}

/** What merging one unit gives. */
interface MergedUnit {
  /** The unit's time in the merged row, if it has one. */
  time: string | undefined
  /** The values taken from the incoming copy. */
  changes: RowValues
  differsFromIncoming: boolean
}

/**
 * @param unit The unit's name.
 * @param properties Its properties that the incoming copy has.
 * @param local This computer's copy.
 * @param incoming The other copy.
 * @returns What the unit comes to.
 */
function mergeUnit(unit: string, properties: string[], local: CopyOfRow, incoming: CopyOfRow): MergedUnit {
  const localTime = local.times[unit]
  const kept: MergedUnit = { time: localTime, changes: {}, differsFromIncoming: false }
  // Nothing of this unit is being merged, so its time isn't either: a time taken for a value that was not would later beat the real change.
  if (properties.length === 0) return kept
  const incomingTime = incoming.times[unit]
  const mine = properties.map((property) => local.values[property] ?? null)
  const theirs = properties.map((property) => incoming.values[property])
  if (JSON.stringify(mine) === JSON.stringify(theirs))
    return { ...kept, time: later(localTime, incomingTime) }
  if (unit === 'status' && isPastPlanning(mine[0]) !== isPastPlanning(theirs[0])) {
    const planned = mine[0] === 'planned' || theirs[0] === 'planned'
    if (planned) return pastPlanning(theirs[0], later(localTime, incomingTime))
  }
  const reference = properties.find((property) => LOCAL_REFERENCES.includes(property))
  const isParentTie =
    reference !== undefined && localTime === incomingTime && mine[0] !== null && theirs[0] !== null
  const incomingWins = isParentTie
    ? compareParents(local.parents?.[reference], incoming.parents?.[reference], localTime)
    : takesIncoming(mine, theirs, localTime, incomingTime)
  // Two parents that can't be compared: each computer keeps its own and neither sends it on.
  if (incomingWins === null) return kept
  if (!incomingWins) return { ...kept, differsFromIncoming: true }
  const taken = Object.fromEntries(properties.map((property) => [property, incoming.values[property]]))
  return { time: incomingTime, changes: taken, differsFromIncoming: false }
}

/**
 * Settles two different parents at equal times by what every computer calls them, so all pick the same one (sync-stamps.md).
 *
 * @param mine The name of this computer's parent, if it has one.
 * @param theirs The name of the other copy's, if it has one.
 * @param time The unit's time, the same on both sides.
 * @returns True when the other copy's parent wins, false when this one does, or null when they can't be compared.
 */
function compareParents(
  mine: string | undefined,
  theirs: string | undefined,
  time: string | undefined
): boolean | null {
  if (time === undefined || mine === undefined || theirs === undefined || mine === theirs) return null
  return theirs > mine
}

/**
 * @param status A flight's status.
 * @returns True once it has been started: flying, or flown.
 */
function isPastPlanning(status: unknown): boolean {
  return status === 'active' || status === 'completed'
}

/**
 * A flight never goes back to planned, whatever the times say: a computer whose clock is wrong must not turn a flight that is flying, or
 * flown, back into a plan. Both computers take the same side of this, so neither keeps sending the other its own.
 *
 * @param theirs The incoming status, when the other of the two is 'planned'.
 * @param time The later of the two times.
 * @returns The status that has been started, kept or taken.
 */
function pastPlanning(theirs: unknown, time: string | undefined): MergedUnit {
  return isPastPlanning(theirs)
    ? { time, changes: { status: theirs }, differsFromIncoming: false }
    : { time, changes: {}, differsFromIncoming: true }
}

/**
 * @param a A time, if any.
 * @param b Another.
 * @returns The later of the two, or whichever there is.
 */
function later(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined) return b
  return b !== undefined && b > a ? b : a
}

/**
 * @param mine This computer's values of a unit.
 * @param theirs The other copy's, known to differ.
 * @param localTime When this computer's last changed.
 * @param incomingTime When the other's did.
 * @returns True when the other copy's values win.
 */
function takesIncoming(
  mine: unknown[],
  theirs: unknown[],
  localTime: string | undefined,
  incomingTime: string | undefined
): boolean {
  if (localTime !== incomingTime) return later(localTime, incomingTime) === incomingTime
  const filled = (values: unknown[]): number => values.filter((value) => value != null).length
  if (filled(mine) !== filled(theirs)) return filled(theirs) > filled(mine)
  return JSON.stringify(theirs) > JSON.stringify(mine)
}

/**
 * Go-arounds are never taken away, whichever copy is newer (flight-go-arounds-repo.ts).
 *
 * @param local This computer's row.
 * @param incoming The other copy.
 * @returns Both copies' go-arounds, or null when the incoming row says nothing of them.
 */
function uniteGoArounds(local: RowValues, incoming: RowValues): { merged: string | null } | null {
  const theirs = incoming.goAroundsJson
  if (theirs === undefined) return null
  const mine = local.goAroundsJson as string | null | undefined
  if ((mine ?? null) === theirs) return null
  return { merged: mergeGoAroundsJson(mine, theirs as string | null) }
}
