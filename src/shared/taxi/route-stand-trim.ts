/**
 * A taxi line to a stand without the stub that doubles back (winglog-backend's docs/plans/flight-test-findings-2026-11-13.md, step 7, decided
 * 2026-12-01). The scenery joins a stand's lead-in to the network at a node a few metres BEHIND where the last taxiway ends (VHHH's N32R: B7
 * ends 6 m past it), so a line that follows the taxiway to its end and then to the lead-in runs on, doubles back and turns about 140 degrees in
 * 8 m, which the route checks (rightly, anywhere else) read as a turn no airliner makes. A pilot leaves the taxiway level with the lead-in's
 * first node and turns onto the lead-in: that is the line drawn.
 *
 * Only a line to a stand, only in its last stretch, and only when the stub is short and does double back.
 */
import { toLocalXy } from '@shared/geo'
import type { TracedRoute } from './route-types'

/** How far back from the end of the line the stub is looked for, in points (the stand, the lead-in's nodes and the taxiway's end). */
const LOOKBACK_POINTS = 6
/** The longest stub that is trimmed, in metres: the run back from the taxiway's end to the lead-in's first node. */
const STUB_MAX_M = 15
/** The stub must turn the line back by more than this, in degrees: a way that goes on is not a stub. */
const DOUBLES_BACK_DEG = 90

/** A point in metres on a flat plane. */
type Xy = [number, number]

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
 * Cuts the corner where a line to a stand runs past the lead-in's first node and back to it.
 *
 * @param route The line, [lon, lat] points, ending at the stand.
 * @returns The line with the doubled-back stub cut: the taxiway is left at the point level with the lead-in's first node, which the line then
 *   goes to. The same line when it has no such stub.
 */
export function trimStandStub(route: TracedRoute): TracedRoute {
  if (route.length < 3) return route
  const refLat = route[0][1]
  const xy: Xy[] = route.map(([lon, lat]) => {
    const { x, y } = toLocalXy({ lat, lon }, refLat)
    return [x, y]
  })
  // The last point that can be the taxiway's end (B) is the one before the lead-in's first node (C); A is the point before B.
  for (let b = route.length - 2; b >= Math.max(1, route.length - LOOKBACK_POINTS); b--) {
    const [a, c] = [b - 1, b + 1]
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
