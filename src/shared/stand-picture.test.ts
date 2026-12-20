import { describe, expect, it } from 'vitest'
import vhhh from '../../scripts/sim/__fixtures__/taxi-suite/VHHH.json'
import egll from '../../scripts/sim/__fixtures__/taxi-suite/EGLL.json'
import zjsy from '../../scripts/sim/__fixtures__/taxi-suite/ZJSY.json'
import { offsetBy } from './geo'
import type { NavdataStand } from './ipc'
import { MAX_ROW_GAP_M, NOSE_AHEAD_M, TERMINAL_GAP_M, buildStandPicture } from './stand-picture'

const VHHH = vhhh.stands as NavdataStand[]
const EGLL = egll.stands as NavdataStand[]
const ZJSY = zjsy.stands as NavdataStand[]

/** The captured stand with this name and suffix. */
function stand(list: NavdataStand[], name: string, suffix = 0): NavdataStand {
  const found = list.find((s) => s.name === name && s.suffix === suffix)
  if (!found) throw new Error(`no stand ${name}/${suffix} in the capture`)
  return found
}

/** A made-up stand `eastM` east and `northM` north of a real one, facing the way it gives. */
function placed(
  from: NavdataStand,
  name: string,
  eastM: number,
  northM: number,
  headingDeg: number
): NavdataStand {
  const at = offsetBy(from, eastM, northM)
  return { name, number: 0, suffix: 0, headingDeg, lat: at.lat, lon: at.lon }
}

describe('buildStandPicture, on the captured Hong Kong gates (D304, D306, D310 face 251°, with a MARS stand’s three entries each)', () => {
  it('finds the row beside a gate, counting each stand once whatever its twin entries', () => {
    const picture = buildStandPicture(stand(VHHH, 'D306'), VHHH)
    expect(picture.remote).toBe(false)
    // D310 lies 327 m off, further than a row's gap allows, so only D304 is in the row (170 m the other way).
    expect(picture.row.map((s) => s.name)).toEqual(['D304'])
    expect(picture.row[0]!.rightM).toBeCloseTo(170, -1)
    expect(Math.abs(picture.row[0]!.aheadM)).toBeLessThan(2)
    expect(picture.mine).toEqual({ name: 'D306', rightM: 0, aheadM: 0 })
    expect(picture.headingDeg).toBeCloseTo(251, 0)
  })

  it('puts the terminal 8 m beyond the row’s furthest nose', () => {
    const picture = buildStandPicture(stand(VHHH, 'D306'), VHHH)
    const furthestNose = Math.max(0, ...picture.row.map((s) => s.aheadM))
    expect(picture.terminalAheadM).toBeCloseTo(furthestNose + NOSE_AHEAD_M + TERMINAL_GAP_M, 6)
    expect(picture.terminalAheadM).toBeGreaterThan(28 - 3)
    expect(picture.terminalAheadM).toBeLessThan(28 + 3)
  })

  it('uses a twin entry as the frame when that is the stand the aircraft was found at, and still finds the row', () => {
    const picture = buildStandPicture(stand(VHHH, 'D306', 23), VHHH)
    expect(picture.row.map((s) => s.name)).toEqual(['D304'])
    expect(picture.remote).toBe(false)
  })

  it('does not count the stand’s own twin entries as a row', () => {
    // W122 has its two halves 56 m apart and nothing else beside it.
    const picture = buildStandPicture(stand(VHHH, 'W122', 23), VHHH)
    expect(picture.remote).toBe(true)
    expect(picture.row).toEqual([])
  })
})

describe('a remote stand, or one with no neighbours loaded', () => {
  it('has no row, so no terminal and no jetway', () => {
    const picture = buildStandPicture(stand(VHHH, 'M22'), VHHH)
    expect(picture).toMatchObject({ remote: true, row: [], terminalAheadM: null })
  })

  it('has none when only itself is loaded', () => {
    const only = stand(VHHH, 'D306')
    expect(buildStandPicture(only, [only]).remote).toBe(true)
  })

  it('has none when the nearest stand facing the same way is beyond a row’s gap', () => {
    // ZJSY 506 and 502 face the same way 166 m apart: a row. 607 and 604 are 205 m apart: not.
    expect(buildStandPicture(stand(ZJSY, '506'), ZJSY).remote).toBe(false)
    expect(buildStandPicture(stand(ZJSY, '607'), ZJSY).remote).toBe(true)
    expect(MAX_ROW_GAP_M).toBe(200)
  })
})

describe('a stand on a pier (London Heathrow’s 246 and 253 face opposite ways)', () => {
  it('does not take the stands across the pier into its row', () => {
    const picture = buildStandPicture(stand(EGLL, '246'), EGLL)
    expect(picture.row.map((s) => s.name)).not.toContain('253')
    expect(picture.remote).toBe(true)
  })
})

describe('a row of gates laid out beside a real stand point, facing 251°', () => {
  const origin = stand(VHHH, 'D306')
  const HEADING = 251
  const toRad = Math.PI / 180

  /** A stand `rightM` to the aircraft's right of the origin and `aheadM` ahead of it, facing the same way. */
  function gate(name: string, rightM: number, aheadM = 0): NavdataStand {
    const east = Math.sin((HEADING + 90) * toRad) * rightM + Math.sin(HEADING * toRad) * aheadM
    const north = Math.cos((HEADING + 90) * toRad) * rightM + Math.cos(HEADING * toRad) * aheadM
    return { ...placed(origin, name, east, north, HEADING), number: 1 }
  }
  const G3 = gate('G3', 0)

  it('orders the row left to right, and leaves out a stand past a gap and one on another nose line', () => {
    const stands = [
      gate('G1', -120),
      gate('G2', -60),
      G3,
      gate('G4', 60),
      gate('G5', 120),
      gate('G9', 400),
      gate('G6', 90, 40)
    ]
    const picture = buildStandPicture(G3, stands)
    expect(picture.row.map((s) => s.name)).toEqual(['G1', 'G2', 'G4', 'G5'])
    expect(picture.row.map((s) => Math.round(s.rightM))).toEqual([-120, -60, 60, 120])
  })

  it('gives a stand at the row’s end its row from one side only', () => {
    const stands = [gate('G1', -120), gate('G2', -60), G3, gate('G4', 60), gate('G5', 120)]
    const end = buildStandPicture(stands[0]!, stands)
    expect(end.row.map((s) => s.name)).toEqual(['G2', 'G3', 'G4', 'G5'])
    expect(end.row.map((s) => Math.round(s.rightM))).toEqual([60, 120, 180, 240])
    expect(end.remote).toBe(false)
  })

  it('sets the terminal beyond the furthest nose in the row, not only beside yours', () => {
    const level = buildStandPicture(G3, [G3, gate('G4', 60)])
    expect(level.terminalAheadM).toBeCloseTo(NOSE_AHEAD_M + TERMINAL_GAP_M, 6)
    const stepped = buildStandPicture(G3, [G3, gate('G4', 60, 10)])
    expect(stepped.terminalAheadM).toBeCloseTo(10 + NOSE_AHEAD_M + TERMINAL_GAP_M, 4)
  })

  it('leaves out a stand facing another way, even in line', () => {
    const across = { ...gate('G7', 60), headingDeg: HEADING + 180 }
    expect(buildStandPicture(G3, [G3, across]).remote).toBe(true)
    const nearlySame = { ...gate('G8', 60), headingDeg: HEADING + 15 }
    expect(buildStandPicture(G3, [G3, nearlySame]).remote).toBe(false)
  })

  it('takes the plain entry of a twin pair, not its halves', () => {
    const plain = gate('G4', 60)
    const half = { ...gate('G4', 80, 8), suffix: 23 }
    const picture = buildStandPicture(G3, [G3, half, plain])
    expect(picture.row).toHaveLength(1)
    expect(Math.round(picture.row[0]!.rightM)).toBe(60)
  })
})
