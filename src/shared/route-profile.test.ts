import { describe, expect, it } from 'vitest'
import type { Waypoint } from './route'
import type { ProfilePoint } from './route-profile'
import {
  clipProfile,
  distanceAlongRoute,
  isDrawableProfile,
  routeProfile,
  stepClimbs,
  zoomWindow
} from './route-profile'

function waypoint(ident: string, lon: number, altitudeFt: number, extra: Partial<Waypoint> = {}): Waypoint {
  return { ident, lon, lat: 0, altitudeFt, segment: 'enroute', ...extra }
}

/** One degree of longitude on the equator is 60 nautical miles, near enough. */
const DEGREE_NM = 60.04

describe('routeProfile', () => {
  it('puts each fix with a planned altitude at its distance along the route', () => {
    const profile = routeProfile([
      waypoint('EGLL', 0, 83),
      waypoint('LAM', 1, 9000),
      waypoint('TOC', 3, 35000),
      waypoint('JFK', 6, 13)
    ])
    expect(profile?.points.map((p) => [p.ident, p.altitudeFt])).toEqual([
      ['EGLL', 83],
      ['LAM', 9000],
      ['TOC', 35000],
      ['JFK', 13]
    ])
    expect(profile?.points.map((p) => Math.round(p.distanceNm))).toEqual([0, 60, 180, 360])
    expect(profile?.totalNm).toBeCloseTo(6 * DEGREE_NM, 0)
    expect(profile?.maxAltitudeFt).toBe(35000)
  })

  it('leaves a middle fix with no altitude out of the line, and stands the two ends on the ground', () => {
    const profile = routeProfile([
      waypoint('A', 0, 0),
      waypoint('NAV', 1, 0),
      waypoint('TOC', 2, 30000),
      waypoint('B', 4, 0)
    ])
    expect(profile?.points.map((p) => [p.ident, p.altitudeFt])).toEqual([
      ['A', 0],
      ['TOC', 30000],
      ['B', 0]
    ])
    // The fix left out still counts towards the distance.
    expect(profile?.points[1]?.distanceNm).toBeCloseTo(2 * DEGREE_NM, 0)
  })

  it('leaves the points along the departure runway out, but counts their distance', () => {
    const runway = (lon: number): Waypoint => waypoint('', lon, 0, { runwayPoint: true })
    const profile = routeProfile([runway(0), runway(0.05), waypoint('DET', 0.5, 4000), waypoint('B', 2, 30)])
    expect(profile?.points.map((p) => p.ident)).toEqual(['DET', 'B'])
    expect(profile?.points[0]?.distanceNm).toBeCloseTo(0.5 * DEGREE_NM, 0)
  })

  it('is null for a route too short to draw', () => {
    expect(routeProfile([])).toBeNull()
    expect(routeProfile([waypoint('A', 0, 100)])).toBeNull()
    // Two points but only one with an altitude and neither at an end.
    expect(
      routeProfile([waypoint('A', 0, 0, { runwayPoint: true }), waypoint('B', 1, 0, { runwayPoint: true })])
    ).toBeNull()
  })
})

describe('isDrawableProfile', () => {
  it('is true for a route that climbs and goes somewhere', () => {
    expect(
      isDrawableProfile(
        routeProfile([waypoint('EGLL', 0, 83), waypoint('TOC', 3, 35000), waypoint('JFK', 6, 13)])
      )
    ).toBe(true)
  })

  it('is false with no profile, no altitude, or no length', () => {
    expect(isDrawableProfile(null)).toBe(false)
    expect(isDrawableProfile(routeProfile([waypoint('A', 0, 0), waypoint('B', 2, 0)]))).toBe(false)
    expect(isDrawableProfile(routeProfile([waypoint('A', 1, 5000), waypoint('B', 1, 5000)]))).toBe(false)
  })
})

describe('distanceAlongRoute', () => {
  const route = [waypoint('A', 0, 0), waypoint('B', 1, 5000), waypoint('C', 3, 0)]
  const cumulative = routeProfile(route)!.cumulativeNm

  it('is the distance of the nearest waypoint', () => {
    expect(distanceAlongRoute(route, cumulative, [0.9, 0])).toBeCloseTo(DEGREE_NM, 0)
    expect(distanceAlongRoute(route, cumulative, [2.8, 0.1])).toBeCloseTo(3 * DEGREE_NM, 0)
    expect(distanceAlongRoute(route, cumulative, [-1, 0])).toBe(0)
  })

  it('is null with no waypoints', () => {
    expect(distanceAlongRoute([], [], [0, 0])).toBeNull()
  })
})

describe('zoomWindow', () => {
  it('puts the aircraft a fifth of the way into the stretch', () => {
    expect(zoomWindow(1000, 500, 250)).toEqual({ fromNm: 450, toNm: 700 })
  })

  it('keeps the stretch inside the route at either end', () => {
    expect(zoomWindow(1000, 10, 250)).toEqual({ fromNm: 0, toNm: 250 })
    expect(zoomWindow(1000, 990, 250)).toEqual({ fromNm: 750, toNm: 1000 })
  })

  it('is the whole route when the route is no longer than the stretch', () => {
    expect(zoomWindow(180, 90, 250)).toEqual({ fromNm: 0, toNm: 180 })
  })
})

describe('clipProfile', () => {
  const point = (
    distanceNm: number,
    altitudeFt: number
  ): { ident: string; distanceNm: number; altitudeFt: number } => ({
    ident: '',
    distanceNm,
    altitudeFt
  })
  const climb = [point(0, 0), point(100, 10000), point(300, 30000), point(500, 30000), point(600, 0)]

  it('keeps the points inside and puts a point on each edge where the line crosses it', () => {
    expect(clipProfile(climb, 50, 400)).toEqual([
      point(50, 5000),
      point(100, 10000),
      point(300, 30000),
      point(400, 30000)
    ])
  })

  it('starts on a point that sits exactly on the edge', () => {
    expect(clipProfile(climb, 100, 300)).toEqual([point(100, 10000), point(300, 30000)])
  })

  it('runs level to the end of the route when the stretch reaches past it', () => {
    expect(clipProfile(climb, 550, 700).at(-1)).toEqual(point(700, 0))
  })
})

describe('stepClimbs', () => {
  const point = (distanceNm: number, altitudeFt: number): ProfilePoint => ({
    ident: '',
    distanceNm,
    altitudeFt
  })

  it('finds the rise to a higher level after a level leg, at the last fix flown level', () => {
    const points = [
      point(0, 0),
      point(20, 12000),
      point(60, 34000),
      point(200, 34000),
      point(260, 36000),
      point(400, 36000)
    ]
    expect(stepClimbs(points)).toEqual([{ ident: '', atNm: 200, fromFt: 34000, toFt: 36000 }])
  })

  it('does not count the climb to the first cruise level, which rises through the fixes without a level leg', () => {
    expect(
      stepClimbs([point(0, 0), point(20, 12000), point(60, 24000), point(100, 36000), point(300, 36000)])
    ).toEqual([])
  })

  it('does not count a low plateau, a departure constraint, or a rise too small to be a step', () => {
    expect(stepClimbs([point(0, 0), point(5, 6000), point(15, 6000), point(30, 14000)])).toEqual([])
    expect(stepClimbs([point(0, 0), point(100, 35000), point(200, 35000), point(300, 35400)])).toEqual([])
  })

  const named = (ident: string, distanceNm: number, altitudeFt: number): ProfilePoint => ({
    ident,
    distanceNm,
    altitudeFt
  })

  it('names the step after the last fix flown level, not the fix before it or the one climbed to', () => {
    const points = [named('AAAAA', 0, 33000), named('DAGGA', 100, 33000), named('BBBBB', 160, 37000)]
    expect(stepClimbs(points)).toEqual([{ ident: 'DAGGA', atNm: 100, fromFt: 33000, toFt: 37000 }])
  })

  it('leaves the name empty for an unnamed fix, and tells repeated names apart by their place', () => {
    const points = [
      named('A', 0, 30000),
      named('  ', 100, 30000),
      named('FIX', 160, 32000),
      named('FIX', 300, 32000),
      named('B', 360, 34000),
      named('FIX', 500, 34000),
      named('C', 560, 36000)
    ]
    expect(stepClimbs(points).map((s) => [s.ident, s.atNm])).toEqual([
      ['', 100],
      ['FIX', 300],
      ['FIX', 500]
    ])
  })

  it('names the last level fix that has a planned altitude when the fix after it has none', () => {
    const profile = routeProfile([
      waypoint('EGLL', 0, 0),
      waypoint('AAAAA', 1, 33000),
      waypoint('DAGGA', 3, 33000),
      waypoint('NOALT', 4, 0),
      waypoint('BBBBB', 5, 37000),
      waypoint('KJFK', 8, 0)
    ])
    expect(stepClimbs(profile?.points ?? []).map((s) => s.ident)).toEqual(['DAGGA'])
  })

  it('follows a climb that passes a fix on the way up, to the level it reaches', () => {
    // SimBrief puts a part-way altitude on a fix reached during the climb: the first leg alone is too small to count.
    const small = [
      named('AAAAA', 0, 35000),
      named('STEPA', 100, 35000),
      named('MIDWY', 130, 35600),
      named('BBBBB', 160, 37000),
      named('CCCCC', 300, 37000)
    ]
    expect(stepClimbs(small)).toEqual([{ ident: 'STEPA', atNm: 100, fromFt: 35000, toFt: 37000 }])
    // Here the first leg alone is big enough, but its altitude is not the planned level.
    const large = small.map((p) => (p.ident === 'MIDWY' ? { ...p, altitudeFt: 36200 } : p))
    expect(stepClimbs(large).map((s) => s.toFt)).toEqual([37000])
  })

  it('finds each of several steps', () => {
    const points = [
      point(0, 0),
      point(50, 30000),
      point(150, 30000),
      point(200, 32000),
      point(300, 32000),
      point(350, 34000)
    ]
    expect(stepClimbs(points).map((s) => s.toFt)).toEqual([32000, 34000])
  })
})
