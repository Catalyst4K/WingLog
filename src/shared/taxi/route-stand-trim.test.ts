import { describe, expect, it } from 'vitest'
import { toLocalXy } from '@shared/geo'
import { trimStandStub } from './route-stand-trim'
import type { TracedRoute } from './route-types'

/** A route from points in metres east and north of a place on the equator: the flat plane the checks use. */
const line = (...metres: [number, number][]): TracedRoute =>
  metres.map(([x, y]) => [x / 111_320, y / 111_320])
const metresOf = (route: TracedRoute): [number, number][] =>
  route.map(([lon, lat]) => {
    const { x, y } = toLocalXy({ lat, lon }, 0)
    return [x, y]
  })

describe('trimStandStub (flight 436 findings, step 7, option B)', () => {
  // A taxiway runs west along y = 0 to its end at x = -50; the lead-in's first node is 8 m back at (-42, -3) and goes south to the stand.
  const STUB = line([0, 0], [-30, 0], [-50, 0], [-42, -3], [-42, -30], [-42, -45])

  it('leaves the taxiway level with the lead-in’s first node and turns onto the lead-in, instead of running to the taxiway’s end and back', () => {
    const trimmed = metresOf(trimStandStub(STUB))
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

  it('leaves a line alone that has no stub: the lead-in goes on from the taxiway’s end, or is too far to be a stub', () => {
    const onward = line([0, 0], [-30, 0], [-50, 0], [-58, -3], [-58, -30])
    expect(trimStandStub(onward)).toBe(onward)
    const farBack = line([0, 0], [-30, 0], [-80, 0], [-50, -20], [-50, -45])
    expect(trimStandStub(farBack)).toBe(farBack)
  })

  it('leaves alone a turn back that is not level with any point of the last segment', () => {
    // C is 8 m back along the taxiway, but the segment A to B is shorter than that, so C's foot falls before A.
    const short = line([0, 0], [-4, 0], [4, -3], [4, -30])
    expect(trimStandStub(short)).toBe(short)
  })

  it('leaves alone a line too short to have one, and a line with a stub only far from its end', () => {
    expect(trimStandStub(line([0, 0], [10, 0]))).toEqual(line([0, 0], [10, 0]))
    const early = line(
      [0, 0],
      [-50, 0],
      [-42, -3],
      ...Array.from({ length: 8 }, (_, i): [number, number] => [-42, -10 - i * 30])
    )
    expect(trimStandStub(early)).toBe(early)
  })
})
