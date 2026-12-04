import type { NavdataTaxiSegment } from '@shared/ipc'
import { describe, expect, it } from 'vitest'
import { buildGraph } from './route-graph'
import { newSearch } from './route-search'
import type { TaxiTraceRequest } from './route-types'

const seg = (
  a: [number, number],
  b: [number, number],
  name: string | null,
  endHoldShort = false
): NavdataTaxiSegment => ({
  startLat: a[0],
  startLon: a[1],
  endLat: b[0],
  endLon: b[1],
  name,
  startHoldShort: false,
  endHoldShort
})

// A, then T, which runs round a loop back to where it started: no hold short on it and no dead end, as WSSS's T (flight 447).
const P0: [number, number] = [1.36, 103.98]
const P1: [number, number] = [1.355, 103.98]
const P2: [number, number] = [1.35, 103.985]
const P3: [number, number] = [1.345, 103.98]
const LOOP = [seg(P0, P1, 'A'), seg(P1, P2, 'T'), seg(P2, P3, 'T'), seg(P3, P1, 'T')]

const request = (
  segments: NavdataTaxiSegment[],
  extra: Partial<TaxiTraceRequest> = {}
): TaxiTraceRequest => ({
  segments,
  taxiways: ['A', 'T'],
  holdingPoint: 'T',
  from: { lat: P0[0], lon: P0[1] },
  ...extra
})
const searchOn = (
  segments: NavdataTaxiSegment[],
  strictEnd: boolean,
  extra: Partial<TaxiTraceRequest> = {}
): unknown => newSearch(request(segments, extra), buildGraph(segments, P0[0]), strictEnd)

describe('newSearch: a strict holding-point search with nowhere to end is not searched (WSSS flight 447, 2026-12-03)', () => {
  it('is null when the holding point taxiway has no hold short and no dead end', () => {
    expect(searchOn(LOOP, true)).toBeNull()
  })

  it('is searched when the holding point taxiway has a hold short', () => {
    const held = [...LOOP.slice(0, 2), seg(P2, P3, 'T', true), LOOP[3]!]
    expect(searchOn(held, true)).not.toBeNull()
  })

  it('is searched when the holding point taxiway has a dead end', () => {
    expect(searchOn([...LOOP, seg(P3, [1.34, 103.975], 'T')], true)).not.toBeNull()
  })

  it("is searched when the end isn't strict: where the name stops ends it", () => {
    expect(searchOn(LOOP, false)).not.toBeNull()
  })

  it('is searched when the runway picks the end: a flagged hold short near its threshold, or a forced one', () => {
    const link = seg(P2, [1.35, 103.99], null, true)
    expect(searchOn([...LOOP, link], true, { runwayThreshold: { lat: 1.35, lon: 103.991 } })).not.toBeNull()
    expect(searchOn(LOOP, true, { holdAt: { lat: P2[0], lon: P2[1] } })).not.toBeNull()
  })

  it('is null when the runway picks the end but no hold short is near its threshold', () => {
    expect(searchOn(LOOP, true, { runwayThreshold: { lat: P2[0], lon: P2[1] } })).toBeNull()
    const farLink = seg(P2, [1.35, 103.99], null, true)
    expect(searchOn([...LOOP, farLink], true, { runwayThreshold: { lat: 1.35, lon: 104.0 } })).toBeNull()
  })

  it('is searched for a stand clearance, with no holding point', () => {
    expect(searchOn(LOOP, true, { holdingPoint: null })).not.toBeNull()
  })
})
