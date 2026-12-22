import { describe, expect, it } from 'vitest'
import { airportClear, clearingRotation, fitGlobe, insideGlobeBounds } from './globe-bounds'
import { prepareArc, projectArc, projectPoint, rotationFor, type LonLat } from './globe-geometry'
import { placeLabel } from './draw-globe'

const EGLL: LonLat = [-0.46, 51.47]
const EGCC: LonLat = [-2.27, 53.35]
const KJFK: LonLat = [-73.78, 40.64]
const WSSS: LonLat = [103.99, 1.35]
const RJTT: LonLat = [139.78, 35.55]
const KSFO: LonLat = [-122.38, 37.62]
const bounds = { left: 620, right: 1220, top: 100, bottom: 730 }

describe('fitGlobe', () => {
  it.each([
    ['London–Manchester', EGLL, EGCC],
    ['London–New York', EGLL, KJFK],
    ['London–Singapore', EGLL, WSSS],
    ['Tokyo–San Francisco', RJTT, KSFO]
  ])('fits every lifted point of %s on a wide globe', (_, a, b) => {
    const radius = 320
    const fit = fitGlobe(bounds, radius, 1, a, b)
    expect(fit.destinationOnly).toBe(false)
    const arc = prepareArc(a, b)!
    const points = projectArc(arc, { ...fit, r: radius * fit.zoom }).flat()
    expect(points).toHaveLength(arc.points.length)
    expect(points.every((point) => insideGlobeBounds(point, bounds))).toBe(true)
  })

  it('keeps Singapore visible when the London route cannot fit', () => {
    const tight = { ...bounds, left: 950 }
    const fit = fitGlobe(tight, 430, 2, EGLL, WSSS)
    expect(fit.destinationOnly).toBe(true)
    expect(fit.zoom).toBe(0.7)
    expect(projectPoint(WSSS, { ...fit, r: 430 * fit.zoom }).point).toEqual([1085, 415])
  })

  it('centres a landing without changing manual zoom', () => {
    const fit = fitGlobe(bounds, 320, 1.8, EGCC)
    expect(fit.zoom).toBe(1.8)
    expect(projectPoint(EGCC, { ...fit, r: 320 * fit.zoom }).point).toEqual([920, 415])
  })
})

describe('label placement', () => {
  it('uses different anchors for clustered airports and never crosses a panel', () => {
    const clear = { left: 80, right: 240, top: 0, bottom: 180 }
    const first = placeLabel([103, 70], 34, 1, clear, [])!
    const second = placeLabel([104, 72], 34, 1, clear, [first])!
    expect(first.left).toBeGreaterThan(103)
    expect(second.top).toBeGreaterThan(first.bottom)
    expect(placeLabel([84, 3], 200, 1, clear, [first, second])).toBeNull()
  })
})

describe('airportClear', () => {
  const page = { left: 0, top: 0, right: 760, bottom: 600 }
  const card = { left: 10, top: 10, right: 400, bottom: 210 }

  it('is true with the ring and a code clear of everything', () => {
    expect(airportClear([500, 300], page, [card])).toBe(true)
  })

  it('is false under a panel, even by the edge of the ring', () => {
    expect(airportClear([200, 100], page, [card])).toBe(false)
    expect(airportClear([200, 214], page, [card])).toBe(false)
  })

  it('is false off the edge of the box', () => {
    expect(airportClear([3, 300], page, [])).toBe(false)
  })

  it('is false where the code has nowhere to go', () => {
    const around = [
      { left: 0, top: 0, right: 760, bottom: 290 },
      { left: 0, top: 310, right: 760, bottom: 600 }
    ]
    expect(airportClear([300, 300], page, around)).toBe(false)
  })
})

describe('clearingRotation', () => {
  // Home at 760 px: the globe centred under a tall totals card, and a logbook that leans east so London sits high on it.
  const frame = { cx: 380, cy: 294, r: 270 }
  const page = { left: 8, top: 8, right: 752, bottom: 556 }
  const card = { left: 10, top: 10, right: 400, bottom: 212 }
  const opening = rotationFor([40, 35])

  it('keeps the opening view while the airport is clear', () => {
    expect(clearingRotation(opening, EGLL, frame, page, [])).toEqual(opening)
  })

  it('turns towards a covered airport until it is clear', () => {
    const behind = projectPoint(EGLL, { ...frame, rotation: opening }).point
    expect(airportClear(behind, page, [card])).toBe(false)
    const turned = clearingRotation(opening, EGLL, frame, page, [card])
    expect(airportClear(projectPoint(EGLL, { ...frame, rotation: turned }).point, page, [card])).toBe(true)
  })

  it('leaves the view alone when nothing would clear it', () => {
    const everything = { left: 0, top: 0, right: 760, bottom: 600 }
    expect(clearingRotation(opening, EGLL, frame, page, [everything])).toEqual(opening)
  })
})
