import { describe, expect, it } from 'vitest'
import {
  greatCircleMidpoint,
  ARC_STEPS,
  DEFAULT_CENTRE,
  MAX_ZOOM,
  MIN_ZOOM,
  TILT,
  dragRotation,
  isVisible,
  openingCentre,
  prepareArc,
  projectArc,
  projectPoint,
  rotationFor,
  weightBand,
  weightedMiddle,
  wheelZoom,
  type GlobeFrame,
  type LonLat
} from './globe-geometry'

const EGLL: LonLat = [-0.4619, 51.4706]
const VHHH: LonLat = [113.915, 22.3089]
const WSSS: LonLat = [103.994, 1.35019]
const KJFK: LonLat = [-73.7789, 40.6398]
const YSSY: LonLat = [151.177, -33.9461]

/** A globe 400 px across its radius, centred at (500, 450), looking at the centre given. */
function frameAt(centre: LonLat): GlobeFrame {
  return { cx: 500, cy: 450, r: 400, rotation: rotationFor(centre) }
}

describe('weightedMiddle', () => {
  it('is the airport itself for one airport', () => {
    const [lon, lat] = weightedMiddle([{ position: EGLL, weight: 3 }]) ?? [NaN, NaN]
    expect(lon).toBeCloseTo(EGLL[0], 6)
    expect(lat).toBeCloseTo(EGLL[1], 6)
  })

  it('leans towards the airport flown most', () => {
    const even = weightedMiddle([
      { position: EGLL, weight: 1 },
      { position: VHHH, weight: 1 }
    ])
    const towardsHongKong = weightedMiddle([
      { position: EGLL, weight: 1 },
      { position: VHHH, weight: 5 }
    ])
    // The middle of the great circle between them, over Russia.
    expect(even?.[0]).toBeCloseTo(73.6, 0)
    expect(towardsHongKong?.[0]).toBeGreaterThan(95)
  })

  it('has none with no weight, or when the airports cancel out', () => {
    expect(weightedMiddle([])).toBeNull()
    expect(weightedMiddle([{ position: EGLL, weight: 0 }])).toBeNull()
    expect(
      weightedMiddle([
        { position: [0, 0], weight: 1 },
        { position: [180, 0], weight: 1 }
      ])
    ).toBeNull()
  })
})

describe('openingCentre', () => {
  it('blends the current airport 35:65 with the middle of the logbook', () => {
    const [lon, lat] = openingCentre([90, 0], [0, 0])
    // 35 % of the way round from 90°E towards 0°E, along the sphere: atan(0.35 / 0.65).
    expect(lon).toBeCloseTo(90 - (Math.atan2(0.35, 0.65) * 180) / Math.PI, 6)
    expect(lat).toBeCloseTo(0, 6)
  })

  it('holds the latitude between -35 and 35, so the globe is never seen from over a pole', () => {
    expect(openingCentre([20, 70], [20, 60])[1]).toBe(35)
    expect(openingCentre(YSSY, [150, -80])[1]).toBe(-35)
  })

  it('uses whichever it has, and 0°E 30°N with neither', () => {
    expect(openingCentre(null, EGLL)).toEqual([EGLL[0], 35])
    expect(openingCentre(WSSS, null)).toEqual(WSSS)
    expect(openingCentre(null, null)).toEqual(DEFAULT_CENTRE)
  })
})

describe('rotation, dragging and zooming', () => {
  it('leans the view towards the centre’s latitude by the tilt', () => {
    expect(rotationFor([62, 26])).toEqual([-62, -26 * TILT])
  })

  it('turns the globe with a drag: right turns it east, down tilts the north towards you', () => {
    const [lambda, phi] = dragRotation([-62, -14], 40, 20, 400)
    expect(lambda).toBeCloseTo(-62 + (40 * 180) / Math.PI / 400, 6)
    expect(phi).toBeCloseTo(-14 - (20 * 180) / Math.PI / 400, 6)
  })

  it('wraps the longitude and holds the view between 60°S and 75°N', () => {
    expect(dragRotation([179, 0], 50, 0, 100)[0]).toBeLessThan(-150)
    expect(dragRotation([0, -70], 0, 10_000, 100)[1]).toBe(-75)
    expect(dragRotation([0, 50], 0, -10_000, 100)[1]).toBe(60)
  })

  it('zooms in on a scroll up and out on a scroll down, within limits', () => {
    expect(wheelZoom(1, -100)).toBeGreaterThan(1)
    expect(wheelZoom(1, 100)).toBeLessThan(1)
    expect(wheelZoom(1, -100_000)).toBe(MAX_ZOOM)
    expect(wheelZoom(1, 100_000)).toBe(MIN_ZOOM)
  })
})

describe('prepareArc', () => {
  it('works out the great circle once, end to end', () => {
    const arc = prepareArc(EGLL, VHHH)
    expect(arc?.points).toHaveLength(ARC_STEPS + 1)
    expect(arc?.points[0][0]).toBeCloseTo(EGLL[0], 6)
    expect(arc?.points[ARC_STEPS][1]).toBeCloseTo(VHHH[1], 6)
  })

  it('lifts a longer flight higher, and the planned flight higher still', () => {
    const short = prepareArc(EGLL, [-2.27, 53.35])
    const long = prepareArc(EGLL, VHHH)
    const planned = prepareArc(EGLL, VHHH, 1.15)
    expect(short?.lift).toBeLessThan(long?.lift ?? 0)
    expect(planned?.lift).toBeCloseTo((long?.lift ?? 0) * 1.15, 9)
    // London to Hong Kong is about 9,630 km, 1.511 rad: 0.02 + 0.11 × 1.511 / π.
    expect(long?.lift).toBeCloseTo(0.02 + (0.11 * 1.511) / Math.PI, 3)
  })

  it('has no line for a flight that lands where it left', () => {
    expect(prepareArc(VHHH, VHHH)).toBeNull()
  })
})

describe('projectPoint and projectArc', () => {
  it('puts the centre of the view at the globe’s centre, facing you', () => {
    const { point, z } = projectPoint([30, 0], { cx: 500, cy: 450, r: 400, rotation: [-30, 0] })
    expect(point[0]).toBeCloseTo(500, 6)
    expect(point[1]).toBeCloseTo(450, 6)
    expect(z).toBeCloseTo(1, 6)
    expect(isVisible(z)).toBe(true)
  })

  it('hides the far side', () => {
    const { z } = projectPoint([-150, 0], { cx: 0, cy: 0, r: 1, rotation: [-30, 0] })
    expect(isVisible(z)).toBe(false)
  })

  it('lifts the middle of a route off the surface and leaves its ends on it', () => {
    const arc = prepareArc(EGLL, VHHH)
    if (!arc) throw new Error('no arc')
    const frame = frameAt([62, 26])
    const [part] = projectArc(arc, frame)
    expect(part).toHaveLength(ARC_STEPS + 1)
    const distance = (p: [number, number]): number => Math.hypot(p[0] - frame.cx, p[1] - frame.cy)
    const start = projectPoint(EGLL, frame).point
    expect(part[0][0]).toBeCloseTo(start[0], 6)
    expect(part[0][1]).toBeCloseTo(start[1], 6)
    const middle = ARC_STEPS / 2
    const surface = projectPoint(arc.points[middle], frame).point
    expect(distance(part[middle])).toBeGreaterThan(distance(surface))
  })

  it('draws only the near side of a route round the back, flattened onto the surface at the edge', () => {
    const arc = prepareArc(EGLL, KJFK)
    if (!arc) throw new Error('no arc')
    // Looking at the Caspian, London is on the near side and New York round the back.
    const frame = frameAt([40, 30])
    const parts = projectArc(arc, frame)
    expect(parts.length).toBeGreaterThan(0)
    const drawn = parts.flat().length
    expect(drawn).toBeLessThan(ARC_STEPS + 1)
    // The last point drawn is at the edge, where the lift has gone: within a pixel or two of the globe's own outline.
    const lastPart = parts[parts.length - 1]
    const edge = lastPart[lastPart.length - 1]
    expect(Math.hypot(edge[0] - frame.cx, edge[1] - frame.cy)).toBeLessThan(frame.r + 2)
  })

  it('draws nothing of a route wholly round the back', () => {
    const arc = prepareArc(EGLL, KJFK)
    if (!arc) throw new Error('no arc')
    expect(projectArc(arc, frameAt([150, -20]))).toEqual([])
  })
})

describe('weightBand', () => {
  it('draws a route stronger the more often it has been flown, in six bands', () => {
    expect([1, 2, 3, 5, 7, 9, 11, 12, 40].map(weightBand)).toEqual([0, 0, 1, 2, 3, 4, 5, 5, 5])
    expect(weightBand(0)).toBe(0)
  })
})

describe('greatCircleMidpoint', () => {
  it('gives the point halfway along the great circle, north of the straight line on a map for a long east-west route', () => {
    const [lon, lat] = greatCircleMidpoint([-0.4619, 51.4706], [-73.7789, 40.6398])
    expect(lon).toBeCloseTo(-41.3, 0)
    expect(lat).toBeGreaterThan(52)
  })

  it('gives the airport itself for a flight that lands where it left', () => {
    const [lon, lat] = greatCircleMidpoint([113.915, 22.3089], [113.915, 22.3089])
    expect(lon).toBeCloseTo(113.915, 3)
    expect(lat).toBeCloseTo(22.3089, 3)
  })
})
