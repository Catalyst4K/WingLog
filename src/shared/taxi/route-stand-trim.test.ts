import { describe, expect, it } from 'vitest'
import { toLocalXy } from '@shared/geo'
import type { NavdataTaxiSegment } from '@shared/ipc'
import { endsAtStand, trimStandStub } from './route-stand-trim'
import type { TracedRoute } from './route-types'

/** A route from points in metres east and north of a place on the equator: the flat plane the checks use. */
const line = (...metres: [number, number][]): TracedRoute =>
  metres.map(([x, y]) => [x / 111_320, y / 111_320])
const metresOf = (route: TracedRoute): [number, number][] =>
  route.map(([lon, lat]) => {
    const { x, y } = toLocalXy({ lat, lon }, 0)
    return [x, y]
  })
/** A network segment between two points of a line, named or not. */
const segment = (from: [number, number], to: [number, number], name: string | null): NavdataTaxiSegment => ({
  startLat: from[1],
  startLon: from[0],
  endLat: to[1],
  endLon: to[0],
  name,
  startHoldShort: false,
  endHoldShort: false
})
/** The network under a line: its first part is the named taxiway, its lead-in unnamed. */
function networkOf(route: TracedRoute, namedUntil: number, name: string | null = 'B7'): NavdataTaxiSegment[] {
  return route.slice(1).map((to, i) => segment(route[i], to, i < namedUntil ? name : null))
}

describe('trimStandStub (flight 436 findings, step 7, option B)', () => {
  // A taxiway runs west along y = 0 to its end at x = -50; the lead-in's first node is 8 m back at (-42, -3) and goes south to the stand.
  const STUB = line([0, 0], [-30, 0], [-50, 0], [-42, -3], [-42, -30], [-42, -45])
  const NETWORK = networkOf(STUB, 2)

  it('leaves the taxiway level with the lead-in’s first node and turns onto the lead-in, instead of running to the taxiway’s end and back', () => {
    const trimmed = metresOf(trimStandStub(STUB, NETWORK))
    expect(trimmed).toHaveLength(6)
    expect(trimmed[0]).toEqual([0, 0])
    expect(trimmed[1][0]).toBeCloseTo(-30, 3)
    // The point on the taxiway level with the lead-in's node: 42 m along, 8 m short of the end.
    expect(trimmed[2][0]).toBeCloseTo(-42, 3)
    expect(trimmed[2][1]).toBeCloseTo(0, 3)
    // Then the lead-in's node, and on as before.
    expect(trimmed[3][0]).toBeCloseTo(-42, 3)
    expect(trimmed[3][1]).toBeCloseTo(-3, 3)
    expect(trimmed.slice(4)).toEqual(metresOf(STUB).slice(4))
  })

  it('never cuts a corner between two named taxiways, only the stand’s own unnamed lead-in', () => {
    // The same shape, but the way back from the taxiway's end is a named taxiway (a junction of A and B), not the lead-in.
    const junction = networkOf(STUB, 3)
    expect(trimStandStub(STUB, junction)).toBe(STUB)
  })

  it('leaves a line alone that has no stub: the lead-in goes on from the taxiway’s end, or is too far to be a stub', () => {
    const onward = line([0, 0], [-30, 0], [-50, 0], [-58, -3], [-58, -30])
    expect(trimStandStub(onward, networkOf(onward, 2))).toBe(onward)
    const farBack = line([0, 0], [-30, 0], [-80, 0], [-50, -20], [-50, -45])
    expect(trimStandStub(farBack, networkOf(farBack, 2))).toBe(farBack)
  })

  it('leaves alone a turn back that is not level with any point of the last segment', () => {
    // C is 8 m back along the taxiway, but the segment A to B is shorter than that, so C's foot falls before A.
    const short = line([0, 0], [-4, 0], [4, -3], [4, -30])
    expect(trimStandStub(short, networkOf(short, 1))).toBe(short)
  })

  it('leaves alone a line too short to have one, and a line with a stub only far from its end', () => {
    const two = line([0, 0], [10, 0])
    expect(trimStandStub(two, [])).toBe(two)
    const early = line(
      [0, 0],
      [-50, 0],
      [-42, -3],
      ...Array.from({ length: 8 }, (_, i): [number, number] => [-42, -10 - i * 30])
    )
    expect(trimStandStub(early, networkOf(early, 1))).toBe(early)
  })
})

describe('endsAtStand', () => {
  const stand = { lat: -45 / 111_320, lon: -42 / 111_320 }
  const STUB = line([0, 0], [-50, 0], [-42, -3], [-42, -45])

  it('is true for a line whose last point is the stand, and false for one that ended at a taxiway’s end (the stand could not be reached)', () => {
    expect(endsAtStand(STUB, stand)).toBe(true)
    expect(endsAtStand(STUB.slice(0, -1), stand)).toBe(false)
    expect(endsAtStand([], stand)).toBe(false)
  })
})
