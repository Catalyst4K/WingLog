import type { NavdataRunway, NavdataStand, NavdataTaxiSegment } from '@shared/ipc'
import { describe, expect, it } from 'vitest'
import {
  boxTaxiClearance,
  clearanceAirport,
  clearanceEnds,
  clearanceRequest,
  startOf,
  traceClearance,
  traceClearanceDetailed
} from './clearance'
import VHHH_436_RAW from './__fixtures__/vhhh-taxi-436-c8-c-f-a-b-n32r.json'
import WSSS_447_RAW from './__fixtures__/wsss-taxi-447-v13-v-r-t-02c.json'
import { toLocalXy } from '@shared/geo'
import { routeProblems, sharpestTurn } from './route-checks'
import { traceTaxiRoute } from './route-trace'
import { trimStandStub } from './route-stand-trim'
import { namedRuns } from './route-repeats'
import { TURN_WINDOW_MAX_DEG } from './route-turns'

describe('boxTaxiClearance', () => {
  it('reads a departure clearance to a holding point (real VHHH boxes, 2026-10-05)', () => {
    expect(
      boxTaxiClearance([
        { title: 'Taxi to Runway', info: '07R' },
        ...['B', 'B', 'V', 'H', 'J'].map((info, i) => ({ title: `Taxi Via ${i + 1}`, info })),
        { title: 'Hold Position', info: 'J1' }
      ])
    ).toEqual({
      taxiways: ['B', 'B', 'V', 'H', 'J'],
      holdingPoint: 'J1',
      stand: null,
      holdShortRunway: null,
      taxiToRunway: '07R'
    })
  })

  it('reads an arrival clearance to a gate (real ZJSY boxes, 2026-10-05)', () => {
    expect(
      boxTaxiClearance([
        { title: 'Taxi to Gate', info: 'Gate 102' },
        { title: 'Taxi Via 1', info: 'A4' },
        { title: 'Taxi Via 2', info: 'D' }
      ])
    ).toEqual({
      taxiways: ['A4', 'D'],
      holdingPoint: null,
      stand: '102',
      holdShortRunway: null,
      taxiToRunway: null
    })
  })

  it('treats a Hold Position naming a runway as a hold short, not a holding point', () => {
    expect(
      boxTaxiClearance([
        { title: 'Taxi Via 1', info: 'C7' },
        { title: 'Hold Position', info: '07C' }
      ])
    ).toMatchObject({ holdingPoint: null, holdShortRunway: '07C' })
  })

  it('reads the first half of a runway crossing from the Hold Short box alone, with no speech (real EGLL boxes, flight 239, 2026-10-15)', () => {
    // Before this the clearance had no end: it was taken for the arrival's, drawn nowhere, and only the spoken "hold short" (which the
    // phone never gets) made the desktop's line appear.
    expect(
      boxTaxiClearance([
        { title: 'Taxi to Runway', info: '27R' },
        { title: 'Taxi Via 1', info: 'LINK 44' },
        { title: 'Taxi Via 2', info: 'T' },
        { title: 'Taxi Via 3', info: 'S' },
        { title: 'Hold Short', info: '27L' }
      ])
    ).toEqual({
      taxiways: ['LINK 44', 'T', 'S'],
      holdingPoint: null,
      stand: null,
      holdShortRunway: '27L',
      taxiToRunway: '27R'
    })
  })

  it('is null when the boxes hold no taxi route', () => {
    expect(boxTaxiClearance([{ title: 'Expect Gate', info: 'Gate 102' }])).toBeNull()
    expect(boxTaxiClearance([])).toBeNull()
  })
})

describe('startOf', () => {
  it('starts from the aircraft, and keeps which way its nose points when that is known', () => {
    expect(startOf({ lat: 22.3089, lon: 113.9146 })).toEqual({ from: { lat: 22.3089, lon: 113.9146 } })
    expect(startOf({ lat: 22.3268, lon: 113.9019, headingDeg: 100.7 })).toEqual({
      from: { lat: 22.3268, lon: 113.9019, headingDeg: 100.7 }
    })
    expect(startOf(null)).toEqual({ from: null })
  })
})

describe('clearanceRequest', () => {
  const clearance = {
    taxiways: ['C7', 'C', 'D', 'C', 'F'],
    holdingPoint: null,
    stand: null,
    holdShortRunway: '07C',
    taxiToRunway: null
  }

  it('starts the trace the way the nose pointed when the clearance arrived (VHHH flight 253: 101°, east along C)', () => {
    const request = clearanceRequest(
      { ...clearance, from: { lat: 22.3268, lon: 113.9019, headingDeg: 100.7 } },
      [],
      null
    )
    expect(request?.from).toEqual({ lat: 22.3268, lon: 113.9019 })
    expect(request?.headingDeg).toBe(100.7)
  })

  it('has no preference when the heading is not known', () => {
    expect(
      clearanceRequest({ ...clearance, from: { lat: 22.3268, lon: 113.9019 } }, [], null)?.headingDeg
    ).toBeNull()
  })
})

describe('clearanceAirport', () => {
  const clearance = {
    taxiways: ['C7'],
    holdingPoint: null,
    stand: null,
    holdShortRunway: null,
    taxiToRunway: null,
    from: { lat: 22.31, lon: 113.91 }
  }
  const segment = (lat: number, lon: number) =>
    ({
      startLat: lat,
      startLon: lon,
      endLat: lat,
      endLon: lon,
      name: 'C7',
      startHoldShort: false,
      endHoldShort: false
    }) as never
  const networks = { VHHH: [segment(22.31, 113.91)], ZJSY: [segment(18.3, 109.4)] }

  it('puts a holding point at the departure and a stand at the arrival', () => {
    expect(clearanceAirport({ ...clearance, holdingPoint: 'J1' }, 'VHHH', 'ZJSY', networks)).toBe('VHHH')
    expect(clearanceAirport({ ...clearance, stand: '102' }, 'VHHH', 'ZJSY', networks)).toBe('ZJSY')
  })

  it('puts a hold short at whichever airport is nearest the aircraft', () => {
    expect(clearanceAirport({ ...clearance, holdShortRunway: '07C' }, 'ZJSY', 'VHHH', networks)).toBe('VHHH')
    expect(clearanceAirport({ ...clearance, holdShortRunway: '07C' }, 'VHHH', 'ZJSY', networks)).toBe('VHHH')
    expect(clearanceAirport({ ...clearance, holdShortRunway: '07C' }, 'VHHH', 'ZJSY', {})).toBe('ZJSY')
  })
})

describe('boxTaxiClearance with the departure clearance boxes (VHHH 2026-10-15, EGLL 2026-10-11)', () => {
  it('is not a taxi clearance: a Taxi to Runway box with a SID and no Taxi Via is the clearance delivery, not the taxi instruction', () => {
    expect(
      boxTaxiClearance([
        { title: 'Taxi to Runway', info: '07R' },
        { title: 'SID', info: 'PECA3X' },
        { title: 'Altitude Clearance', info: 'FL140' },
        { title: 'Squawk', info: '0103' }
      ])
    ).toBeNull()
  })
})

describe('boxTaxiClearance with only the Taxi to Runway and Taxi Via boxes (WSSS 2026-10-19)', () => {
  it('takes the last taxiway as the holding point, for the runway named', () => {
    expect(
      boxTaxiClearance([
        { title: 'Taxi to Runway', info: '02C' },
        { title: 'Taxi Via 1', info: 'P' },
        { title: 'Taxi Via 2', info: 'T' }
      ])
    ).toEqual({
      taxiways: ['P', 'T'],
      holdingPoint: 'T',
      stand: null,
      holdShortRunway: null,
      taxiToRunway: '02C'
    })
  })

  it("is the departure airport's clearance: the line is looked for on the departure's taxi network, not the arrival's (the WSSS no-line bug)", () => {
    const box = boxTaxiClearance([
      { title: 'Taxi to Runway', info: '02C' },
      { title: 'Taxi Via 1', info: 'P' },
      { title: 'Taxi Via 2', info: 'T' }
    ])!
    const clearance = { ...box, from: { lat: 1.363, lon: 103.995 } }
    expect(clearanceAirport(clearance, 'WSSS', 'EGLL', {})).toBe('WSSS')
  })

  it('leaves a clearance with a Hold Short, Hold Position or gate as it was', () => {
    const via = [
      { title: 'Taxi to Runway', info: '27R' },
      { title: 'Taxi Via 1', info: 'S' }
    ]
    expect(boxTaxiClearance([...via, { title: 'Hold Short', info: '27L' }])).toMatchObject({
      holdingPoint: null,
      holdShortRunway: '27L'
    })
    expect(boxTaxiClearance([...via, { title: 'Hold Position', info: 'A1' }])).toMatchObject({
      holdingPoint: 'A1'
    })
    expect(boxTaxiClearance([{ title: 'Taxi to Gate', info: 'Gate 102' }, ...via.slice(1)])).toMatchObject({
      holdingPoint: null,
      stand: '102'
    })
  })
})

describe('traceClearance', () => {
  it('traces nothing before the aircraft position is known', () => {
    expect(
      traceClearance(
        {
          taxiways: ['A'],
          holdingPoint: 'A1',
          stand: null,
          holdShortRunway: null,
          taxiToRunway: null,
          from: null
        },
        [],
        null
      )
    ).toBeNull()
  })

  it('shows the rest of the clearance from the aircraft when it is already past the start (EGCC 2026-10-18)', () => {
    const seg = (a: [number, number], b: [number, number], name: string): NavdataTaxiSegment => ({
      startLat: a[0],
      startLon: a[1],
      endLat: b[0],
      endLon: b[1],
      name,
      startHoldShort: false,
      endHoldShort: false
    })
    const segments = [
      seg([53.344, -2.284], [53.349, -2.28], 'VC'),
      seg([53.349, -2.28], [53.35, -2.279], 'V'),
      seg([53.35, -2.279], [53.353, -2.2815], 'A'),
      seg([53.353, -2.2815], [53.355, -2.284], 'D')
    ]
    const route = traceClearance(
      {
        taxiways: ['VC', 'V', 'A', 'D'],
        holdingPoint: null,
        stand: null,
        holdShortRunway: null,
        taxiToRunway: null,
        from: { lat: 53.353, lon: -2.2815 }
      },
      segments,
      null
    )
    expect(route).toEqual([
      [-2.2815, 53.353],
      [-2.284, 53.355]
    ])
  })

  it("follows a taxiway the sim splits into numbered pieces, so the line starts at the aircraft (ZUCK 2026-10-20: 'via M, G, H1' with M1 and M2)", () => {
    const seg = (
      a: [number, number],
      b: [number, number],
      name: string,
      holdShort = false
    ): NavdataTaxiSegment => ({
      startLat: a[0],
      startLon: a[1],
      endLat: b[0],
      endLon: b[1],
      name,
      startHoldShort: false,
      endHoldShort: holdShort
    })
    // The apron (M2, M1), the parallel taxiway G, then H1 to the runway's hold short: no segment is named just "M".
    const segments = [
      seg([29.727, 106.655], [29.7275, 106.6556], 'M2'),
      seg([29.7275, 106.6556], [29.7275, 106.66], 'M1'),
      seg([29.7275, 106.66], [29.72, 106.66], 'G'),
      seg([29.72, 106.66], [29.715, 106.66], 'G'),
      seg([29.715, 106.66], [29.715, 106.662], 'H1', true)
    ]
    const route = traceClearance(
      {
        taxiways: ['M', 'G', 'H1'],
        holdingPoint: 'H1',
        stand: null,
        holdShortRunway: null,
        taxiToRunway: '03L',
        from: { lat: 29.727, lon: 106.655 }
      },
      segments,
      null
    )
    expect(route?.[0]).toEqual([106.655, 29.727])
    expect(route?.at(-1)).toEqual([106.662, 29.715])
  })
})

describe('a stand clearance with a suffix (VHHH flight 436, 2026-11-13: "Taxi to Gate N32R")', () => {
  // MSFS facility data trimmed to 250 m either side of the taxi; rows [startLat, startLon, endLat, endLon, name, startHoldShort, endHoldShort].
  const segments: NavdataTaxiSegment[] = (
    VHHH_436_RAW as [number, number, number, number, string | null, number, number][]
  ).map(([startLat, startLon, endLat, endLon, name, startHoldShort, endHoldShort]) => ({
    startLat,
    startLon,
    endLat,
    endLon,
    name,
    startHoldShort: startHoldShort === 1,
    endHoldShort: endHoldShort === 1
  }))
  // BeyondATC's "N32R" is the twin with the sim's suffix 29 (its saved airport lists gate N 32 suffix R at the same heading and place).
  const N32: NavdataStand = {
    name: 'N32',
    number: 32,
    suffix: 0,
    headingDeg: 161.011,
    lat: 22.31414534384843,
    lon: 113.92862486374908
  }
  const N32_R: NavdataStand = {
    name: 'N32',
    number: 32,
    suffix: 29,
    headingDeg: 161.015,
    lat: 22.314096641829128,
    lon: 113.92851484995053
  }
  const boxes = [
    { title: 'Taxi to Gate', info: 'Gate N32R' },
    { title: 'Taxi Via 1', info: 'C8' },
    { title: 'Taxi Via 2', info: 'C' },
    { title: 'Taxi Via 3', info: 'F' },
    { title: 'Cross Runway', info: '07C' },
    { title: 'Taxi Via 4', info: 'A' },
    { title: 'Taxi Via 5', info: 'B' }
  ]
  const distanceM = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number =>
    Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180))

  describe('the exact trace, checked as the taxi line checks it (flight 436 findings, step 7)', () => {
    const clearance = {
      ...boxTaxiClearance(boxes)!,
      from: { lat: 22.32803, lon: 113.90531, headingDeg: 100 }
    }
    const ends = clearanceEnds(clearance, [N32, N32_R], [])
    const request = clearanceRequest(clearance, segments, ends.stand, ends.threshold, ends.holdShortRunway)!
    // The exact trace itself, not the line the app draws (which is the pathfinder's when the exact one fails the checks).
    const exact = traceTaxiRoute({ ...request, budget: { left: 1e9 } })!
    const chosen = traceClearanceDetailed(
      clearance,
      segments,
      ends.stand,
      ends.threshold,
      ends.holdShortRunway
    )!
    const flat = (route: [number, number][]): [number, number][] =>
      route.map(([lon, lat]) => {
        const { x, y } = toLocalXy({ lat, lon }, route[0][1])
        return [x, y]
      })
    const lengthM = (route: [number, number][]): number => {
      const xy = flat(route)
      return xy.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - xy[k][0], p[1] - xy[k][1]), 0)
    }

    it('the traced line as the scenery gives it fails two checks, a sharp turn and a taxiway driven again; with the stub at the stand cut it fails only the loop, and the app draws the pathfinder’s line, which passes every check', () => {
      expect(routeProblems(exact, request).sort()).toEqual(['sharp-turn', 'taxiway-driven-again'])
      expect(routeProblems(trimStandStub(exact, segments), request)).toEqual(['taxiway-driven-again'])
      expect(chosen.kind).toBe('pathfinder')
      expect(chosen.problems).toEqual([])
      expect(chosen.exactProblems).toEqual(['taxiway-driven-again'])
    })

    it('drives taxiway A11 twice: on to A, A12 and B and back to A11, a loop of about 130 m that the pathfinder’s line does not make', () => {
      expect(namedRuns(exact, segments)).toEqual([
        'C8',
        'C',
        'F',
        'F7',
        'A10',
        'A11',
        'A',
        'A12',
        'B',
        'A11',
        'B8',
        'B7'
      ])
      expect(namedRuns(chosen.route, segments)).toEqual(['C8', 'C', 'F', 'F7', 'A10', 'A11', 'B8', 'B7'])
      expect(lengthM(exact) - lengthM(chosen.route)).toBeGreaterThan(100)
      expect(lengthM(exact) - lengthM(chosen.route)).toBeLessThan(160)
    })

    it('has the 8 m hairpin where B7 ends and the stand’s lead-in begins in the line as the scenery gives it: 187 degrees in a 60 m window against the 135 allowed', () => {
      const xy = flat(exact)
      const hairpin = Math.hypot(xy.at(-4)![0] - xy.at(-3)![0], xy.at(-4)![1] - xy.at(-3)![1])
      expect(hairpin).toBeLessThan(10)
      expect(sharpestTurn(xy)).toBeGreaterThan(TURN_WINDOW_MAX_DEG)
    })

    it('leaves B7 6 m short of its end, level with the lead-in’s first node, and turns 90 degrees onto the lead-in (the stub cut; option B)', () => {
      const trimmed = trimStandStub(exact, segments)
      const xy = flat(trimmed)
      const raw = flat(exact)
      // Same line to the last stretch; the same number of points: the taxiway's end is no longer visited, the foot is in its place.
      expect(trimmed).toHaveLength(exact.length)
      expect(trimmed.slice(0, -4)).toEqual(exact.slice(0, -4))
      const foot = xy.at(-4)!
      const end = raw.at(-4)!
      expect(Math.hypot(foot[0] - end[0], foot[1] - end[1])).toBeGreaterThan(4)
      expect(Math.hypot(foot[0] - end[0], foot[1] - end[1])).toBeLessThan(8)
      // The turn at the foot: the taxiway's heading to the lead-in's, about 90 degrees.
      const turn = (i: number): number => {
        const [a, b, c] = [xy[i - 1], xy[i], xy[i + 1]]
        const d = Math.abs(
          ((Math.atan2(c[0] - b[0], c[1] - b[1]) - Math.atan2(b[0] - a[0], b[1] - a[1])) * 180) / Math.PI
        )
        return d > 180 ? 360 - d : d
      }
      expect(turn(xy.length - 4)).toBeGreaterThan(75)
      expect(turn(xy.length - 4)).toBeLessThan(105)
      expect(sharpestTurn(xy)).toBeLessThanOrEqual(TURN_WINDOW_MAX_DEG)
    })

    it('trims the pathfinder’s line the same way: it passes every check, and ends at the stand', () => {
      expect(routeProblems(chosen.route, request)).toEqual([])
      const [lon, lat] = chosen.route.at(-1)!
      expect(distanceM({ lat, lon }, N32_R)).toBeLessThan(5)
    })

    // It fails today, which is the point: with the stub cut the traced line still loops round A, A12 and B and drives A11 twice, so the exact line is
    // not drawn. It turns into an unexpected pass only if the loop goes too, which is when the traced line would be drawn instead of the pathfinder's.
    it.fails('is a route an aircraft could taxi', () => {
      expect(routeProblems(trimStandStub(exact, segments), request)).toEqual([])
    })
  })

  it('draws the line to the stand, not to the end of the last taxiway 400 m short of it', () => {
    const clearance = {
      ...boxTaxiClearance(boxes)!,
      from: { lat: 22.32803, lon: 113.90531, headingDeg: 100 }
    }
    expect(clearance.stand).toBe('N32R')
    const { stand, threshold, holdShortRunway } = clearanceEnds(clearance, [N32, N32_R], [])
    expect(stand).toBe(N32_R)
    const traced = traceClearanceDetailed(clearance, segments, stand, threshold, holdShortRunway)
    const [lon, lat] = traced!.route.at(-1)!
    expect(distanceM({ lat, lon }, N32_R)).toBeLessThan(30)
  })
})

describe('a holding point taxiway with no hold short at a large airport (WSSS flight 447, 2026-12-03: "Taxi to Runway 02C via V13, V, R, T")', () => {
  // WSSS's whole drivable taxi network as the sim gave it (6,073 segments); rows [startLat, startLon, endLat, endLon, name, startHoldShort,
  // endHoldShort]. T has no hold short and no dead end, so the first search, for the first hold short of T, could only end by
  // running out: it spent the whole 60,000-state budget, and the search by the runway and the pathfinder had none left. Nothing was drawn.
  const segments: NavdataTaxiSegment[] = (
    WSSS_447_RAW as [number, number, number, number, string | null, number, number][]
  ).map(([startLat, startLon, endLat, endLon, name, startHoldShort, endHoldShort]) => ({
    startLat,
    startLon,
    endLat,
    endLon,
    name,
    startHoldShort: startHoldShort === 1,
    endHoldShort: endHoldShort === 1
  }))
  const RUNWAY_02C: NavdataRunway = {
    ident: '02C',
    headingTrueDeg: 23,
    lengthM: 4000,
    widthM: 60,
    surface: 4,
    thresholdLat: 1.3289066609787161,
    thresholdLon: 103.98500127127546,
    displacedThresholdM: 0
  }
  const clearance = {
    ...boxTaxiClearance([
      { title: 'Taxi to Runway', info: '02C' },
      { title: 'Taxi Via 1', info: 'V13' },
      { title: 'Taxi Via 2', info: 'V' },
      { title: 'Taxi Via 3', info: 'R' },
      { title: 'Taxi Via 4', info: 'T' }
    ])!,
    // Where the A380 stood when the boxes came (the flight's capture), after the pushback, nose south.
    from: { lat: 1.3665514437329986, lon: 103.98795441996258, headingDeg: 173.18077919284457 }
  }
  const distanceM = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number =>
    Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180))

  it('traces the line along V, R and T to the hold short off T by the 02C threshold', () => {
    const { stand, threshold, holdShortRunway, runways } = clearanceEnds(clearance, [], [RUNWAY_02C])
    const traced = traceClearanceDetailed(clearance, segments, stand, threshold, holdShortRunway, runways)
    expect(traced).not.toBeNull()
    expect(traced!.kind).toBe('exact')
    expect(traced!.problems).toEqual([])
    const runs = namedRuns(traced!.route, segments)
    // Not yet right: Callum drove V13 to where it meets V, but the line steps on to V by the link beside the stand (FIRST_CHANCE_BIAS
    // takes the next taxiway at the first chance), and one re-route puts it back on V13. A known gap, reported in flight-447-notes step 1;
    // when it is fixed this should expect V13 first.
    expect(runs.filter((name) => ['V', 'R', 'T'].includes(name))).toEqual(['V', 'R', 'T'])
    // The hold short on the link off T's end, 173 m from the threshold, where the aircraft turned on to 02C.
    const [lon, lat] = traced!.route.at(-1)!
    expect(distanceM({ lat, lon }, { lat: 1.3285435362954257, lon: 103.98348742208938 })).toBeLessThan(5)
  })
})
