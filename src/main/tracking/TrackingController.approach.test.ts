/**
 * The approach phase through TrackingController (winglog-backend's docs/plans/approach-phase.md, steps 2 and 3): the recorder is given the
 * nearest airport and BeyondATC's "Cleared Approach" episode, a flight picked up in the air starts in Approach when it is on one, and a
 * go-around is saved on the flight row. The position is the default EGLL one of the other controller tests, on Heathrow's real runways.
 */
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { parseGoArounds } from '@shared/go-arounds'
import type { FlightPhase, SimTelemetry } from '@shared/ipc'
import { createAircraft } from '../db/aircraft-repo'
import { createDb, type WingLogDb } from '../db/client'
import { dbFlightStore } from '../db/flight-store'
import { createFlight, getFlight, recordOn, startFlight } from '../db/flight-repo'
import { createTrackPoint } from '../db/track-point-repo'
import { logger } from '../logging/logger'
import type { SimConnectSource } from '../sim/SimConnectSource'
import { INITIAL_PHASE_STATE, buildTrackPoint } from './flight-phase-step'
import { TrackingController } from './TrackingController'

/** An airborne sample over Heathrow, gear down, level. */
function sample(over: Partial<SimTelemetry> = {}): SimTelemetry {
  return {
    latitude: 51.4775,
    longitude: -0.4614,
    altitudeM: 400,
    altitudeAglM: 390,
    verticalSpeedMs: 0,
    pressureAltitudeM: 400,
    indicatedAirspeedMs: 80,
    machSpeed: 0.2,
    groundSpeedMs: 80,
    headingTrueDeg: 270,
    pitchDeg: 0,
    bankDeg: 0,
    gForce: 1,
    windSpeedMs: 3,
    windDirectionDeg: 250,
    onGround: false,
    gearHandlePosition: 1,
    engineCombustion1: true,
    fuelTotalKg: 5000,
    slewActive: false,
    simRate: 1,
    ...over
  } as SimTelemetry
}

/** A SimConnectSource double: a real emitter and a settable last sample. */
function fakeSim(): EventEmitter & SimConnectSource & { setLast: (t: SimTelemetry) => void } {
  const emitter = new EventEmitter() as EventEmitter &
    SimConnectSource & { setLast: (t: SimTelemetry) => void }
  let last: SimTelemetry | undefined
  emitter.getLastTelemetry = () => last
  emitter.setLast = (t) => {
    last = t
  }
  return emitter
}

describe('TrackingController: the approach phase', () => {
  let db: WingLogDb
  let flightId: number
  let aircraftId: number

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    flightId = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGLL' }).id
  })

  /**
   * An active flight whose last saved track point is in `phase`, resumed by a new controller (as after a restart).
   *
   * @param phase The phase the flight was in.
   * @param landed Whether the flight row has a landing time.
   * @returns The controller and its sim.
   */
  function resumedIn(
    phase: FlightPhase,
    landed = false
  ): { controller: TrackingController; sim: ReturnType<typeof fakeSim> } {
    startFlight(db, flightId, 5000)
    if (landed) recordOn(db, flightId)
    createTrackPoint(db, buildTrackPoint(flightId, { ...INITIAL_PHASE_STATE, phase }, sample(), new Date()))
    const sim = fakeSim()
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.resume(flightId)
    return { controller, sim }
  }

  it('a Cleared Approach episode reaches the recorder: cruise inside 15 nm becomes Approach once it has not climbed for 10 s', () => {
    const { controller, sim } = resumedIn('cruise')
    controller.setClearedApproachEpisode(Date.now())
    for (let i = 0; i < 12; i++) sim.emit('telemetry', sample())
    expect(controller.getActive()?.phase).toBe('approach')
  })

  it("the selected approach's fixes reach the recorder: passing the IAF starts Approach, and the Cleared Approach box no longer does", () => {
    const iaf = { ident: 'IAF', lat: 51.9, lon: -0.4614 }
    const asked: number[] = []
    const a = resumedIn('cruise')
    a.controller.setApproachFixesSource((id) => {
      asked.push(id)
      return [iaf]
    })
    // An episode with fixes known, level inside 15 nm of Luton's runway, 6 nm from the IAF: nothing.
    a.controller.setClearedApproachEpisode(Date.now())
    for (let i = 0; i < 12; i++) a.sim.emit('telemetry', sample({ latitude: 52.0 }))
    expect(a.controller.getActive()?.phase).toBe('cruise')
    expect(asked.every((id) => id === flightId)).toBe(true)
    // Over the IAF (seen farther than 3 nm first): Approach.
    for (let i = 0; i < 12; i++) a.sim.emit('telemetry', sample({ latitude: 51.9 }))
    expect(a.controller.getActive()?.phase).toBe('approach')
  })

  it('a suggested approach (not chosen) leaves the box a signal even with fixes known (D4)', () => {
    const { controller, sim } = resumedIn('cruise')
    controller.setApproachFixesSource(
      () => [{ ident: 'IAF', lat: 51.9, lon: -0.4614 }],
      () => false
    )
    controller.setClearedApproachEpisode(Date.now())
    for (let i = 0; i < 12; i++) sim.emit('telemetry', sample({ latitude: 52.0 }))
    expect(controller.getActive()?.phase).toBe('approach')
  })

  it('a source with no fixes (no approach selected, or no legs) leaves the box a signal', () => {
    const { controller, sim } = resumedIn('cruise')
    controller.setApproachFixesSource(() => null)
    controller.setClearedApproachEpisode(Date.now())
    for (let i = 0; i < 12; i++) sim.emit('telemetry', sample())
    expect(controller.getActive()?.phase).toBe('approach')
  })

  it('without an episode the same level flight stays cruise', () => {
    const { controller, sim } = resumedIn('cruise')
    for (let i = 0; i < 12; i++) sim.emit('telemetry', sample())
    expect(controller.getActive()?.phase).toBe('cruise')
  })

  it('an episode sent while no flight is tracked is ignored, and does not carry to the next flight', () => {
    const idle = new TrackingController(dbFlightStore(db), fakeSim())
    expect(() => idle.setClearedApproachEpisode(Date.now())).not.toThrow()
    const { controller, sim } = resumedIn('cruise')
    for (let i = 0; i < 12; i++) sim.emit('telemetry', sample())
    expect(controller.getActive()?.phase).toBe('cruise')
  })

  it('the nearest airport reaches the recorder: low and near Heathrow, after coming down, is Approach with no box and no gear', () => {
    const { controller, sim } = resumedIn('cruise')
    for (let i = 0; i < 12; i++) {
      sim.emit('telemetry', sample({ altitudeM: 3000, altitudeAglM: 2990, gearHandlePosition: 1 }))
    }
    expect(controller.getActive()?.phase).toBe('cruise')
    for (let i = 0; i < 12; i++) {
      sim.emit('telemetry', sample({ altitudeM: 800, altitudeAglM: 790, verticalSpeedMs: -1 }))
    }
    expect(controller.getActive()?.phase).toBe('approach')
  })

  it('saves a go-around from the approach on the flight row, once, with its time and the airport', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(Date.UTC(2026, 10, 21, 12, 56, 0))
      const { sim } = resumedIn('approach')
      for (let i = 0; i < 3; i++) {
        sim.emit('telemetry', sample({ altitudeAglM: 80, altitudeM: 90, verticalSpeedMs: -2 }))
        vi.advanceTimersByTime(1000)
      }
      for (let i = 0; i < 12; i++) {
        sim.emit(
          'telemetry',
          sample({ altitudeAglM: 200 + i * 10, altitudeM: 210 + i * 10, verticalSpeedMs: 4 })
        )
        vi.advanceTimersByTime(1000)
      }
      const saved = parseGoArounds(getFlight(db, flightId)?.goAroundsJson)
      expect(saved).toEqual([{ atUtc: '2026-11-21T12:56:00.000Z', kind: 'approach', icao: 'EGLL' }])
    } finally {
      vi.useRealTimers()
    }
  })

  it('saves a touch-and-go as a go-around after a touchdown', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(Date.UTC(2026, 10, 21, 13, 0, 0))
      const { sim } = resumedIn('landing', true)
      const ground = sample({ onGround: true, altitudeAglM: 0, altitudeM: 25, groundSpeedMs: 60 })
      for (let i = 0; i < 3; i++) {
        sim.emit('telemetry', ground)
        vi.advanceTimersByTime(1000)
      }
      for (let i = 0; i < 14; i++) {
        sim.emit(
          'telemetry',
          sample({ altitudeAglM: 30, altitudeM: 55, verticalSpeedMs: 4, groundSpeedMs: 70 })
        )
        vi.advanceTimersByTime(1000)
      }
      const saved = parseGoArounds(getFlight(db, flightId)?.goAroundsJson)
      expect(saved).toEqual([{ atUtc: '2026-11-21T13:00:03.000Z', kind: 'afterTouchdown', icao: 'EGLL' }])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a go-around is not the liftoff: no OFF time for a flight with none (flight-447-notes D1, OFF only from the ground)', () => {
    const { controller, sim } = resumedIn('approach')
    for (let i = 0; i < 3; i++)
      sim.emit('telemetry', sample({ altitudeAglM: 80, altitudeM: 90, verticalSpeedMs: -2 }))
    for (let i = 0; i < 12; i++)
      sim.emit('telemetry', sample({ altitudeAglM: 200, altitudeM: 210, verticalSpeedMs: 4 }))
    expect(controller.getActive()?.phase).toBe('climb')
    expect(getFlight(db, flightId)?.actualOffUtc).toBeNull()
  })

  it('a touch-and-go is not the liftoff either', () => {
    const { controller, sim } = resumedIn('landing', true)
    for (let i = 0; i < 3; i++)
      sim.emit('telemetry', sample({ onGround: true, altitudeAglM: 0, altitudeM: 25, groundSpeedMs: 60 }))
    for (let i = 0; i < 14; i++)
      sim.emit(
        'telemetry',
        sample({ altitudeAglM: 30, altitudeM: 55, verticalSpeedMs: 4, groundSpeedMs: 70 })
      )
    expect(controller.getActive()?.phase).toBe('climb')
    expect(getFlight(db, flightId)?.actualOffUtc).toBeNull()
  })

  it('a failure saving a go-around is logged and does not stop the tracking', () => {
    const { controller, sim } = resumedIn('approach')
    const store = dbFlightStore(db)
    const failing = new TrackingController(
      {
        ...store,
        addGoAround: () => {
          throw new Error('disk full')
        }
      },
      sim
    )
    failing.resume(flightId)
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    for (let i = 0; i < 3; i++)
      sim.emit('telemetry', sample({ altitudeAglM: 80, altitudeM: 90, verticalSpeedMs: -2 }))
    for (let i = 0; i < 12; i++)
      sim.emit('telemetry', sample({ altitudeAglM: 200, altitudeM: 210, verticalSpeedMs: 4 }))
    expect(error).toHaveBeenCalledWith(expect.stringContaining('could not save a go-around'))
    expect(failing.getActive()?.phase).toBe('climb')
    expect(controller.getActive()?.phase).toBeDefined()
  })

  it('a flight picked up in the air, low, near Heathrow and descending, starts in Approach', () => {
    const sim = fakeSim()
    sim.setLast(sample({ altitudeAglM: 600, altitudeM: 610, verticalSpeedMs: -3 }))
    const controller = new TrackingController(dbFlightStore(db), sim)
    const newId = controller.startFree({ aircraftId, depIcao: 'EGLL', arrIcao: 'EGLL', flightNumber: null })
    expect(controller.getActive()).toEqual({ flightId: newId, phase: 'approach' })
  })

  it('a flight picked up in the air at cruise level stays a cruise start', () => {
    const sim = fakeSim()
    sim.setLast(sample({ altitudeAglM: 9000, altitudeM: 9010, verticalSpeedMs: 0 }))
    const controller = new TrackingController(dbFlightStore(db), sim)
    const newId = controller.startFree({ aircraftId, depIcao: 'EGLL', arrIcao: 'EGLL', flightNumber: null })
    expect(controller.getActive()).toEqual({ flightId: newId, phase: 'cruise' })
  })
})
