/**
 * A flight's go-arounds, as saved on the flight row (`flight.go_arounds_json`, winglog-backend's docs/plans/approach-phase.md, step 3): a JSON
 * array of `{ atUtc, kind, icao }`. The column crosses the network with the flight row, so it is read defensively wherever it is used.
 */

/** Where a go-around was flown from. */
export type GoAroundKind = 'approach' | 'afterTouchdown'

/** One go-around. */
export interface SavedGoAround {
  /** When: the approach's lowest point, or the lift-off after a touchdown (ISO UTC). */
  atUtc: string
  kind: GoAroundKind
  /** The airport, or null when none was known. */
  icao: string | null
}

/** The most go-arounds one flight keeps, so a bad value cannot grow the row without limit. */
const MAX_GO_AROUNDS = 50

/**
 * @param value Anything.
 * @returns The go-around it is, or null when it is not a well-formed one.
 */
function toGoAround(value: unknown): SavedGoAround | null {
  if (typeof value !== 'object' || value === null) return null
  const { atUtc, kind, icao } = value as Record<string, unknown>
  if (typeof atUtc !== 'string' || Number.isNaN(Date.parse(atUtc))) return null
  if (kind !== 'approach' && kind !== 'afterTouchdown') return null
  if (icao !== null && typeof icao !== 'string') return null
  return { atUtc, kind, icao: typeof icao === 'string' && icao.length <= 8 ? icao : null }
}

/**
 * @param json The column's value.
 * @returns The go-arounds in it, oldest first. A missing, malformed or partly malformed value gives what could be read, never an error.
 */
export function parseGoArounds(json: string | null | undefined): SavedGoAround[] {
  if (!json) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const list: SavedGoAround[] = []
  for (const item of parsed.slice(0, MAX_GO_AROUNDS)) {
    const goAround = toGoAround(item)
    if (goAround) list.push(goAround)
  }
  return list.sort((a, b) => Date.parse(a.atUtc) - Date.parse(b.atUtc))
}

/**
 * @param list The go-arounds.
 * @returns The column's value, or null for none.
 */
export function serializeGoArounds(list: readonly SavedGoAround[]): string | null {
  return list.length === 0 ? null : JSON.stringify(list.slice(0, MAX_GO_AROUNDS))
}

/**
 * Both lists together, each go-around once (the same time and kind), oldest first. A go-around is never taken away, so a whole-row write from
 * another computer that does not have it yet (an older copy of the flight) cannot wipe it: the sim PC keeps its own (Callum, 2026-11-30).
 *
 * @param local The column's value here.
 * @param incoming The column's value on the row being applied.
 * @returns The merged column value.
 */
export function mergeGoAroundsJson(
  local: string | null | undefined,
  incoming: string | null | undefined
): string | null {
  const seen = new Set<string>()
  const merged: SavedGoAround[] = []
  for (const goAround of [...parseGoArounds(local), ...parseGoArounds(incoming)]) {
    const key = `${goAround.atUtc}|${goAround.kind}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(goAround)
  }
  return serializeGoArounds(merged.sort((a, b) => Date.parse(a.atUtc) - Date.parse(b.atUtc)))
}
