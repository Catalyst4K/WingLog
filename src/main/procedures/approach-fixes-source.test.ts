import { describe, expect, it, vi } from 'vitest'
vi.mock('../logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }))
import type { NavdataLeg } from '@shared/ipc'
import type { ProcedureRequest } from '@shared/procedure-selection'
import { createApproachFixesSource } from './approach-fixes-source'

const leg = (fixIdent: string, fixLatitude: number): NavdataLeg => ({
  type: 15,
  fixIdent,
  fixType: 'W',
  fixLatitude,
  fixLongitude: 0.5,
  turnDirection: 0,
  courseDeg: 0,
  altitude1: 0,
  altitude2: 0,
  speedLimit: 0,
  routeDistanceM: 0
})

const request = (identifier: string, transition: string | null = 'LAM'): ProcedureRequest => ({
  icao: 'EGLL',
  kind: 'approach',
  identifier,
  runway: null,
  transition
})

/** A source over a settable request and legs, and a clock the test moves. */
function setup(legs: NavdataLeg[] = [leg('LAM', 51.6), leg('FF09L', 51.5)]) {
  const state = { request: request('ILS 09L') as ProcedureRequest | null, legs, now: 1_000_000 }
  const getProcedureWaypoints = vi.fn(() => state.legs)
  const source = createApproachFixesSource({
    selection: { approachRequest: (id) => (id === 7 ? state.request : null) },
    navdata: { getProcedureWaypoints },
    now: () => state.now
  })
  return { state, source, getProcedureWaypoints }
}

describe('createApproachFixesSource', () => {
  it("gives the selected approach's fixes, asking the cache for its transition", () => {
    const { source, getProcedureWaypoints } = setup()
    expect(source(7)?.map((f) => f.ident)).toEqual(['LAM', 'FF09L'])
    expect(getProcedureWaypoints).toHaveBeenCalledWith('EGLL', 'approach', 'ILS 09L', null, 'LAM')
  })

  it('is null for a flight that is not the one shown, with no approach selected, and for a visual approach (its legs are made up)', () => {
    const { state, source, getProcedureWaypoints } = setup()
    expect(source(8)).toBeNull()
    state.request = null
    expect(source(7)).toBeNull()
    state.request = request('Visual 27L', null)
    expect(source(7)).toBeNull()
    expect(getProcedureWaypoints).not.toHaveBeenCalled()
  })

  it('keeps the fixes for a minute, then asks the cache again', () => {
    const { state, source, getProcedureWaypoints } = setup()
    source(7)
    state.now += 59_000
    source(7)
    expect(getProcedureWaypoints).toHaveBeenCalledTimes(1)
    state.now += 2_000
    source(7)
    expect(getProcedureWaypoints).toHaveBeenCalledTimes(2)
  })

  it('is null while the legs are not cached, asks again after 15 s, and picks them up when they arrive', () => {
    const { state, source, getProcedureWaypoints } = setup([])
    expect(source(7)).toBeNull()
    state.now += 10_000
    expect(source(7)).toBeNull()
    expect(getProcedureWaypoints).toHaveBeenCalledTimes(1)
    state.legs = [leg('LAM', 51.6)]
    state.now += 6_000
    expect(source(7)?.map((f) => f.ident)).toEqual(['LAM'])
  })

  it('a failing cache read is logged and counts as unknown legs, asked again after 15 s', () => {
    const { state, source, getProcedureWaypoints } = setup()
    getProcedureWaypoints.mockImplementationOnce(() => {
      throw new Error('db')
    })
    expect(source(7)).toBeNull()
    state.now += 5_000
    expect(source(7)).toBeNull()
    expect(getProcedureWaypoints).toHaveBeenCalledTimes(1)
    state.now += 11_000
    expect(source(7)?.map((f) => f.ident)).toEqual(['LAM', 'FF09L'])
  })

  it('looks again at once when the choice changes (another approach or transition)', () => {
    const { state, source, getProcedureWaypoints } = setup()
    source(7)
    state.request = request('ILS 09L', 'BNN')
    source(7)
    expect(getProcedureWaypoints).toHaveBeenCalledTimes(2)
  })
})
