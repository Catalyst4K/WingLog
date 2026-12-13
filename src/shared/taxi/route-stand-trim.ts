/**
 * A taxi line to a stand without the stub that doubles back at its lead-in. The scenery joins a stand's lead-in to the network at a node a few
 * metres BEHIND where the last taxiway ends, so a line that follows the taxiway to its end and then to the lead-in runs on, doubles back and turns
 * about 140 degrees in 8 m, which the route checks (rightly, anywhere else) read as a turn no airliner makes. A pilot leaves the taxiway level
 * with the lead-in's first node and turns onto the lead-in: that is the line drawn.
 *
 * Only a line that ends at the stand, only where the doubled-back piece is the stand's own unnamed lead-in, only when it is short and does double
 * back (winglog-backend's docs/plans/flight-test-findings-2026-11-13.md, step 7). A corner between two taxiways is never cut.
 */
import { toLocalXy } from '@shared/geo'
import type { NavdataTaxiSegment } from '@shared/ipc'
import { nodeKey } from './route-graph'
import type { Xy } from './route-checks'
import type { TracedRoute } from './route-types'

/** How far back from the end of the line the stub is looked for, in points (the stand, the lead-in's nodes and the taxiway's end). */
const LOOKBACK_POINTS = 6
/** The longest stub that is trimmed, in metres: the run back from the taxiway's end to the lead-in's first node. */
const STUB_MAX_M = 15
/** The stub must turn the line back by more than this, in degrees: a way that goes on is not a stub. */
const DOUBLES_BACK_DEG = 90
/** How near the line's last point must be to the stand to be the stand, in degrees (about a metre). */
const AT_STAND_DEG = 0.00001

/**
 * @param a A direction in metres.
 * @param b Another.
 * @returns The angle between them, in degrees (0 to 180).
 */
function angleBetween(a: Xy, b: Xy): number {
  const lengths = Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1])
  if (lengths === 0) return 0
  const cos = Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / lengths))
  return (Math.acos(cos) * 180) / Math.PI
}

/**
 * @param route A line, [lon, lat] points.
 * @param stand The stand the clearance names.
 * @returns Whether the line ends at the stand: a line that fell back to where the last taxiway ends does not.
 */
export function endsAtStand(route: TracedRoute, stand: { lat: number; lon: number }): boolean {
  const last = route.at(-1)
  return (
    last !== undefined &&
    Math.abs(last[1] - stand.lat) < AT_STAND_DEG &&
    Math.abs(last[0] - stand.lon) < AT_STAND_DEG
  )
}

/**
 * Cuts the corner where a line to a stand runs past the lead-in's first node and back to it.
 *
 * @param route The line, [lon, lat] points, ending at the stand.
 * @param segments The taxi network, to tell the stand's unnamed lead-in from a named taxiway.
 * @returns The line with the doubled-back stub cut: the taxiway is left at the point level with the lead-in's first node, which the line then
 *   goes to. The same line when it has no such stub.
 */
export function trimStandStub(route: TracedRoute, segments: NavdataTaxiSegment[]): TracedRoute {
  if (route.length < 3) return route
  const named = new Set<string>()
  for (const s of segments) {
    if (s.name === null) continue
    const a = nodeKey(s.startLat, s.startLon)
    const b = nodeKey(s.endLat, s.endLon)
    named.add(`${a}>${b}`)
    named.add(`${b}>${a}`)
  }
  const refLat = route[0][1]
  const xy: Xy[] = route.map(([lon, lat]) => {
    const { x, y } = toLocalXy({ lat, lon }, refLat)
    return [x, y]
  })
  // The last point that can be the taxiway's end (B) is the one before the lead-in's first node (C); A is the point before B.
  for (let b = route.length - 2; b >= Math.max(1, route.length - LOOKBACK_POINTS); b--) {
    const [a, c] = [b - 1, b + 1]
    // The way from B to C is the lead-in's own: not a named taxiway.
    if (named.has(`${nodeKey(route[b][1], route[b][0])}>${nodeKey(route[c][1], route[c][0])}`)) continue
    const ab: Xy = [xy[b][0] - xy[a][0], xy[b][1] - xy[a][1]]
    const bc: Xy = [xy[c][0] - xy[b][0], xy[c][1] - xy[b][1]]
    const abLength = Math.hypot(ab[0], ab[1])
    if (abLength === 0 || Math.hypot(bc[0], bc[1]) > STUB_MAX_M) continue
    if (angleBetween(ab, bc) <= DOUBLES_BACK_DEG) continue
    // Where the foot of C falls on A to B: C is level with that point.
    const t = ((xy[c][0] - xy[a][0]) * ab[0] + (xy[c][1] - xy[a][1]) * ab[1]) / (abLength * abLength)
    if (t <= 0 || t >= 1) continue
    const foot: [number, number] = [
      route[a][0] + t * (route[b][0] - route[a][0]),
      route[a][1] + t * (route[b][1] - route[a][1])
    ]
    return [...route.slice(0, b), foot, ...route.slice(c)]
  }
  return route
}
