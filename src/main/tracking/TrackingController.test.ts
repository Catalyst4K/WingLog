import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { SimTelemetry } from '@shared/ipc'
import { createDb, type WingLogDb } from '../db/client'
import { createAircraft } from '../db/aircraft-repo'
import {
  abandonFlight,
  createFlight,
  getFlight,
  getFlightUuidById,
  getInProgressFlight,
  listFlights
} from '../db/flight-repo'
import { getLandingByFlight, listLandingsByFlight } from '../db/landing-repo'
import { getAircraftIdForTitle } from '../db/settings-repo'
import { createTrackPoint, listTrackPoints } from '../db/track-point-repo'
import type { SimConnectSource } from '../sim/SimConnectSource'
import type { SimAirfieldMatch } from '../airports/sim-airfield'
import { navdataRunway } from '../db/schema'
import { logger } from '../logging/logger'
import { TrackingController } from './TrackingController'
import { dbFlightStore } from '../db/flight-store'

function telemetry(overrides: Partial<SimTelemetry>): SimTelemetry {
  return {
    latitude: 51.4775,
    longitude: -0.4614,
    altitudeM: 25,
    pressureAltitudeM: 25,
    altitudeAglM: 0,
    verticalSpeedMs: 0,
    indicatedAirspeedMs: 0,
    trueAirspeedMs: 0,
    machSpeed: 0,
    groundSpeedMs: 0,
    headingTrueDeg: 270,
    pitchDeg: 0,
    bankDeg: 0,
    onGround: true,
    gForce: 1,
    fuelTotalKg: 10000,
    totalWeightKg: 70000,
    windSpeedMs: 3,
    windDirectionDeg: 250,
    engineCombustion1: false,
    gearHandlePosition: 1,
    flapsHandleIndex: 0,
    parkingBrakeOn: true,
    atcId: 'TEST',
    atcModel: 'A320',
    title: 'Test Aircraft',
    simRate: 1,
    slewActive: false,
    ...overrides
  }
}

/** A minimal SimConnectSource double: real EventEmitter plus a settable "last telemetry". */
function fakeSimConnectService(): EventEmitter &
  SimConnectSource & {
    setLastTelemetry: (t: SimTelemetry | undefined) => void
  } {
  const emitter = new EventEmitter() as EventEmitter &
    SimConnectSource & {
      setLastTelemetry: (t: SimTelemetry | undefined) => void
    }
  let last: SimTelemetry | undefined
  emitter.getLastTelemetry = () => last
  emitter.setLastTelemetry = (t) => {
    last = t
  }
  return emitter
}

describe('TrackingController', () => {
  let db: WingLogDb
  let sim: ReturnType<typeof fakeSimConnectService>
  let flightId: number

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    sim = fakeSimConnectService()
    const aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    flightId = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' }).id
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("only enters takeoff on one of the departure's cached runways (flight 230, VHHH, 2026-10-05)", () => {
    const aircraftId = createAircraft(db, { registration: 'B-HSA', icaoType: 'A320' }).id
    const vhhhFlight = createFlight(db, { aircraftId, depIcao: 'VHHH', arrIcao: 'ZJSY' }).id
    // VHHH's real 07R/25L from the navdata cache.
    for (const end of [
      { ident: '07R', headingTrueDeg: 70.8805, thresholdLat: 22.296249133, thresholdLon: 113.898088015 },
      { ident: '25L', headingTrueDeg: 250.8805, thresholdLat: 22.307392794, thresholdLon: 113.932832502 }
    ]) {
      db.insert(navdataRunway)
        .values({
          icao: 'VHHH',
          lengthM: 3787.4,
          widthM: 60.6,
          surface: 0,
          source: 'sim-facility',
          fetchedAt: '2026-10-05T00:00:00Z',
          ...end
        })
        .run()
    }
    const base = { engineCombustion1: true, parkingBrakeOn: false, onGround: true }
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(vhhhFlight)
    sim.emit('telemetry', telemetry({ engineCombustion1: true, parkingBrakeOn: true }))
    sim.emit(
      'telemetry',
      telemetry({ ...base, groundSpeedMs: 5, latitude: 22.30309808, longitude: 113.91080964 })
    )
    expect(controller.getActive()?.phase).toBe('taxi')

    // 35 kt on the parallel taxiway, 291 m off 25L.
    sim.emit(
      'telemetry',
      telemetry({ ...base, groundSpeedMs: 18.3, latitude: 22.30237804, longitude: 113.90856782 })
    )
    expect(controller.getActive()?.phase).toBe('taxi')

    // The real roll on 07R.
    sim.emit(
      'telemetry',
      telemetry({ ...base, groundSpeedMs: 19.8, latitude: 22.29686586, longitude: 113.90006854 })
    )
    expect(controller.getActive()?.phase).toBe('takeoff')
  })

  it('refuses to start without a live telemetry sample', () => {
    const controller = new TrackingController(dbFlightStore(db), sim)
    expect(() => controller.start(flightId)).toThrow('Not connected')
  })

  it('refuses to start tracking a nonexistent flight', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    expect(() => controller.start(99999)).toThrow('not found')
  })

  it('refuses to start a flight that was deleted (a delete that reached this computer by sync), and leaves it deleted', () => {
    sim.setLastTelemetry(telemetry({}))
    abandonFlight(db, flightId)
    const controller = new TrackingController(dbFlightStore(db), sim)

    expect(() => controller.start(flightId)).toThrow('not found')
    expect(getFlight(db, flightId)?.status).toBe('planned')
    expect(controller.getActive()).toBeUndefined()
  })

  it('starting a deleted flight does not first retire the stale flight being tracked', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)
    const other = createFlight(db, {
      aircraftId: getFlight(db, flightId)?.aircraftId as number,
      depIcao: 'EGLL',
      arrIcao: 'EGCC'
    })
    abandonFlight(db, other.id)

    expect(() => controller.start(other.id)).toThrow('not found')
    expect(controller.getActive()?.flightId).toBe(flightId)
    expect(getFlight(db, flightId)?.status).toBe('active')
  })

  it('marks the flight active and snapshots fuel on start', () => {
    sim.setLastTelemetry(telemetry({ fuelTotalKg: 12345 }))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)

    const flight = getFlight(db, flightId)
    expect(flight?.status).toBe('active')
    expect(flight?.fuelOutKg).toBe(12345)
    expect(controller.getActive()).toEqual({ flightId, phase: 'preflight' })
  })

  it('refuses to start a second flight while one is already being tracked', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)
    expect(() => controller.start(flightId)).toThrow('Already tracking')
  })

  it('auto-abandons a different stale flight with zero real progress, then starts the new one', () => {
    const aircraftId = createAircraft(db, { registration: 'G-WXYZ', icaoType: 'A320' }).id
    const otherFlightId = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' }).id

    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId) // still preflight: never took off, no points recorded

    controller.start(otherFlightId)

    expect(controller.getActive()).toEqual({ flightId: otherFlightId, phase: 'preflight' })
    expect(getFlight(db, flightId)?.status).toBe('active') // status untouched, per deleteFlight
    expect(getInProgressFlight(db)?.id).toBe(otherFlightId) // stale one no longer surfaces
    expect(getFlight(db, otherFlightId)?.status).toBe('active')
  })

  it('still refuses to start a different flight once the current one has recorded real track points', () => {
    const aircraftId = createAircraft(db, { registration: 'G-WXYZ', icaoType: 'A320' }).id
    const otherFlightId = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'EGCC' }).id

    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)
    sim.emit('telemetry', telemetry({})) // first tick always persists a track_point

    expect(() => controller.start(otherFlightId)).toThrow('Already tracking')
    expect(controller.getActive()).toEqual({ flightId, phase: 'preflight' })
  })

  it('persists points and emits them as telemetry streams in', () => {
    vi.useFakeTimers()
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)

    const emitted: number[] = []
    controller.on('point', (p) => emitted.push(p.id))

    sim.emit('telemetry', telemetry({}))
    vi.advanceTimersByTime(1_000)
    sim.emit('telemetry', telemetry({}))

    expect(emitted).toHaveLength(2)
    expect(listTrackPoints(db, flightId)).toHaveLength(2)
  })

  it('records off/on/completion and stops tracking at shutdown', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)
    const events: string[] = []
    controller.on('point', (point) => events.push(point.phase))
    controller.on('completed', () => events.push('completed'))

    sim.emit('telemetry', telemetry({ engineCombustion1: true }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
    )
    expect(getFlight(db, flightId)?.actualOffUtc).toBeTruthy()

    for (let i = 0; i < 32; i++) {
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 230, verticalSpeedMs: 0.1 })
      )
    }
    for (let i = 0; i < 32; i++) {
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 200, verticalSpeedMs: -3 })
      )
    }
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 65, verticalSpeedMs: -1.5 })
    )
    expect(getFlight(db, flightId)?.actualOnUtc).toBeTruthy()

    sim.emit('telemetry', telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 10 }))
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: false, onGround: true, groundSpeedMs: 0, parkingBrakeOn: true })
    )

    const finished = getFlight(db, flightId)
    expect(finished?.status).toBe('completed')
    expect(controller.getActive()).toBeUndefined()
    // All these ticks share one instant, as two ticks under a second apart do: the shutdown point is still stored and sent, and
    // before the completion, so the window showing the flight hears that it ended.
    expect(events.slice(-2)).toEqual(['shutdown', 'completed'])
    // Nothing follows it: a window can't be told about the finished flight again.
    const heard = events.length
    sim.emit('telemetry', telemetry({ engineCombustion1: false, onGround: true, groundSpeedMs: 0 }))
    expect(events).toHaveLength(heard)
  })

  it("records the landing's verticalSpeedMs from the last airborne tick, not the touchdown tick", () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)

    sim.emit('telemetry', telemetry({ engineCombustion1: true }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
    )
    for (let i = 0; i < 32; i++) {
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 230, verticalSpeedMs: 0.1 })
      )
    }
    for (let i = 0; i < 32; i++) {
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 200, verticalSpeedMs: -3 })
      )
    }
    // Last airborne tick, still descending hard...
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 65, verticalSpeedMs: -3.72 })
    )
    // ...then the touchdown tick itself, sink rate already bled off by gear compression —
    // matches the real flare-timing gap the flight-replay-harness fixed this to fix.
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -0.83 })
    )

    const landing = getLandingByFlight(db, flightId)
    expect(landing?.verticalSpeedMs).toBe(-3.72)
  })

  it('prefers a fresh touchdownSeverity reading (high-rate stream) over previousTelemetry', () => {
    vi.useFakeTimers()
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)

    sim.emit('telemetry', telemetry({ engineCombustion1: true }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
    )
    for (let i = 0; i < 32; i++) {
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 230, verticalSpeedMs: 0.1 })
      )
    }
    for (let i = 0; i < 32; i++) {
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 200, verticalSpeedMs: -3 })
      )
    }
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 65, verticalSpeedMs: -3.72 })
    )
    // The high-rate stream detects ground contact fractionally before the primary 1 Hz
    // stream's own onGround edge, per SimConnectService's own real design.
    sim.emit('touchdownSeverity', { verticalSpeedMs: -4.5 })
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -0.83 })
    )

    expect(getLandingByFlight(db, flightId)?.verticalSpeedMs).toBe(-4.5)
  })

  it('ignores a stale touchdownSeverity reading, falling back to previousTelemetry instead', () => {
    vi.useFakeTimers()
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)

    sim.emit('telemetry', telemetry({ engineCombustion1: true }))
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
    )
    for (let i = 0; i < 12; i++) {
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 230, verticalSpeedMs: 0.1 })
      )
    }
    // A touchdownSeverity reading that arrives, then goes stale (a much earlier bounce/false
    // start) before the real touchdown tick — must not be reused for this touchdown.
    sim.emit('touchdownSeverity', { verticalSpeedMs: -99 })
    vi.advanceTimersByTime(3_001)
    for (let i = 0; i < 32; i++) {
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 200, verticalSpeedMs: -3 })
      )
    }
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 65, verticalSpeedMs: -3.72 })
    )
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -0.83 })
    )

    expect(getLandingByFlight(db, flightId)?.verticalSpeedMs).toBe(-3.72)
  })

  it('freezes recording while the sim reports paused', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)

    sim.emit('paused', true)
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40, onGround: false }))
    expect(controller.getActive()?.phase).toBe('preflight')

    sim.emit('paused', false)
    sim.emit('telemetry', telemetry({ engineCombustion1: true }))
    expect(controller.getActive()?.phase).toBe('pushback')
  })

  describe('the OFF time and a climb from cruise (flight-447-notes D1: cruise goes back to climb on a step climb)', () => {
    const air = (verticalSpeedMs: number): SimTelemetry =>
      telemetry({
        engineCombustion1: true,
        onGround: false,
        altitudeAglM: 10_000,
        groundSpeedMs: 230,
        verticalSpeedMs
      })
    const ticks = (count: number, verticalSpeedMs: number): void => {
      for (let i = 0; i < count; i++) sim.emit('telemetry', air(verticalSpeedMs))
    }

    it('does not stamp OFF on the first step climb of a flight started while already level in the air', () => {
      sim.setLastTelemetry(air(0))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)
      ticks(10, 0)
      expect(controller.getActive()?.phase).toBe('cruise')
      ticks(30, 7)
      expect(controller.getActive()?.phase).toBe('climb')
      expect(getFlight(db, flightId)?.actualOffUtc).toBeNull()
    })

    it('still records OFF at the takeoff, and keeps it through a step climb hours later', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-09-01T12:00:00.000Z'))
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)
      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      vi.setSystemTime(new Date('2026-09-01T12:10:00.000Z'))
      sim.emit('telemetry', air(12))
      expect(getFlight(db, flightId)?.actualOffUtc).toBe('2026-09-01T12:10:00.000Z')
      ticks(10, 0)
      expect(controller.getActive()?.phase).toBe('cruise')
      vi.setSystemTime(new Date('2026-09-01T15:00:00.000Z'))
      ticks(30, 7)
      expect(controller.getActive()?.phase).toBe('climb')
      expect(getFlight(db, flightId)?.actualOffUtc).toBe('2026-09-01T12:10:00.000Z')
    })
  })

  it(
    "excludes a real in-session pause from the completed flight's block/air minutes " +
      '(real case: pausing mid-cruise to test this exact thing inflated the logged time)',
    () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-09-01T12:00:00.000Z'))
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      // preflight -> pushback -> taxi -> takeoff -> climb, each a real elapsed tick apart.
      vi.setSystemTime(new Date('2026-09-01T12:01:00.000Z'))
      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      vi.setSystemTime(new Date('2026-09-01T12:02:00.000Z'))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      vi.setSystemTime(new Date('2026-09-01T12:03:00.000Z'))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      vi.setSystemTime(new Date('2026-09-01T12:10:00.000Z'))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      expect(getFlight(db, flightId)?.actualOffUtc).toBe('2026-09-01T12:10:00.000Z')

      // A real 20-minute pause mid-cruise.
      vi.setSystemTime(new Date('2026-09-01T13:00:00.000Z'))
      sim.emit('paused', true)
      vi.setSystemTime(new Date('2026-09-01T13:20:00.000Z'))
      sim.emit('paused', false)

      // -> cruise -> descent -> landing (touchdown, actualOnUtc).
      for (let i = 0; i < 32; i++) {
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 230, verticalSpeedMs: 0.1 })
        )
      }
      for (let i = 0; i < 32; i++) {
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 200, verticalSpeedMs: -3 })
        )
      }
      vi.setSystemTime(new Date('2026-09-01T14:00:00.000Z'))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 65, verticalSpeedMs: -1.5 })
      )
      expect(getFlight(db, flightId)?.actualOnUtc).toBe('2026-09-01T14:00:00.000Z')

      // -> taxi -> shutdown.
      sim.emit('telemetry', telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 10 }))
      vi.setSystemTime(new Date('2026-09-01T14:05:00.000Z'))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: false, onGround: true, groundSpeedMs: 0, parkingBrakeOn: true })
      )

      const finished = getFlight(db, flightId)
      expect(finished?.status).toBe('completed')
      // Raw air time 12:10 -> 14:00 = 110 min, minus the 20-minute pause = 90.
      expect(finished?.airMinutes).toBe(90)
      vi.useRealTimers()
    }
  )

  it('deletes the flight on stop() rather than completing it or saving it as abandoned', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)
    controller.stop()

    // getFlight is an internal FK-resolution lookup that still finds a tombstoned row
    // (flight-repo.test.ts's own deleteFlight tests rely on the same distinction) — every
    // user-facing list is what actually needs to come back empty.
    expect(listFlights(db)).toEqual([])
    expect(controller.getActive()).toBeUndefined()
  })

  it('with "Finish flights automatically" off, stays active when parked and shut down until finish()', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.setAutoFinish(false)
    controller.start(flightId)
    const points: string[] = []
    controller.on('point', (p) => points.push(p.phase))

    sim.emit('telemetry', telemetry({ engineCombustion1: true }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
    )
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 65, verticalSpeedMs: -1.5 })
    )
    sim.emit('telemetry', telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 10 }))
    sim.emit(
      'telemetry',
      telemetry({ engineCombustion1: false, onGround: true, groundSpeedMs: 0, parkingBrakeOn: true })
    )

    expect(getFlight(db, flightId)?.status).toBe('active')
    expect(controller.getActive()).toBeDefined()
    // Never recorded at all — a 'shutdown' point is what Track reads as "auto-completed".
    expect(points).not.toContain('shutdown')

    controller.finish()
    expect(getFlight(db, flightId)?.status).toBe('completed')
  })

  it('completes the flight on finish() using the last known fuel figure, without waiting for shutdown', () => {
    sim.setLastTelemetry(telemetry({ fuelTotalKg: 9000 }))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)

    sim.setLastTelemetry(telemetry({ fuelTotalKg: 4000 }))
    controller.finish()

    const finished = getFlight(db, flightId)
    expect(finished?.status).toBe('completed')
    expect(finished?.fuelInKg).toBe(4000)
    expect(controller.getActive()).toBeUndefined()
  })

  it('corrects fuel_out_kg to the reading at the first real ground movement, not the tracking-start snapshot', () => {
    // Mirrors a real case (flight-test-findings-2026-09-06.md #3): the value captured at
    // the instant tracking starts can be stale post-reload telemetry or simply "before
    // ground fuel service finished" — this correction is what fixes both.
    sim.setLastTelemetry(telemetry({ fuelTotalKg: 10187 }))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(10187)

    // Still sitting at the gate (refuel in progress) — not yet pushback/engine-start, so
    // no correction should happen on this tick.
    sim.emit('telemetry', telemetry({ fuelTotalKg: 6504 }))
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(10187)

    // Engine start alone isn't enough — still at the stand.
    sim.emit('telemetry', telemetry({ fuelTotalKg: 6504, engineCombustion1: true }))
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(10187)

    // First real movement (pushback) — off-blocks.
    sim.emit('telemetry', telemetry({ fuelTotalKg: 6500, engineCombustion1: true, groundSpeedMs: 1 }))
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(6500)

    // A later tick's fuel figure (normal burn during pushback/taxi) must not overwrite
    // the one already locked in.
    sim.emit('telemetry', telemetry({ fuelTotalKg: 6490, engineCombustion1: true, groundSpeedMs: 5 }))
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(6500)
  })

  it('ignores a stale post-reload engine reading and the refuel after it (real flight 223, VHHH, 2026-09-30)', () => {
    // Real sequence: tracking starts on a leftover 10,185 kg reading that briefly reports
    // an engine running, the sim then settles to the aircraft's 3,000 kg default, GSX
    // refuels to ~6,268 kg over half an hour, then pushback. Before this fix the stale
    // engine tick locked in 10,184 kg and the logbook showed 7,174 kg burned of 6,268.
    sim.setLastTelemetry(telemetry({ fuelTotalKg: 10185 }))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)

    sim.emit('telemetry', telemetry({ fuelTotalKg: 10184, engineCombustion1: true }))
    sim.emit('telemetry', telemetry({ fuelTotalKg: 3000, engineCombustion1: true }))
    sim.emit('telemetry', telemetry({ fuelTotalKg: 6268, engineCombustion1: true }))
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(10185) // still provisional

    sim.emit('telemetry', telemetry({ fuelTotalKg: 6268, engineCombustion1: true, groundSpeedMs: 1.2 }))
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(6268)
  })

  it('falls back to the first airborne tick when no ground movement was ever seen', () => {
    sim.setLastTelemetry(telemetry({ fuelTotalKg: 9000 }))
    const controller = new TrackingController(dbFlightStore(db), sim)
    controller.start(flightId)
    sim.emit('telemetry', telemetry({ fuelTotalKg: 8800, engineCombustion1: true }))
    sim.emit(
      'telemetry',
      telemetry({
        fuelTotalKg: 8700,
        engineCombustion1: true,
        onGround: false,
        groundSpeedMs: 80,
        verticalSpeedMs: 10
      })
    )
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(8700)
  })

  it('keeps the departure fuel of a flight first tracked in the air when it is resumed', () => {
    sim.setLastTelemetry(telemetry({ fuelTotalKg: 50_000, onGround: false, groundSpeedMs: 200 }))
    const before = new TrackingController(dbFlightStore(db), sim)
    before.start(flightId)
    sim.emit('telemetry', telemetry({ fuelTotalKg: 50_000, onGround: false, groundSpeedMs: 200 }))
    expect(getFlight(db, flightId)?.fuelOutKg).toBe(50_000)

    // WingLog restarts: a new controller on a new sim connection.
    const sim2 = fakeSimConnectService()
    const after = new TrackingController(dbFlightStore(db), sim2)
    after.resume(flightId)
    sim2.emit('telemetry', telemetry({ fuelTotalKg: 20_000, onGround: false, groundSpeedMs: 200 }))

    expect(getFlight(db, flightId)?.fuelOutKg).toBe(50_000)
  })

  it('finish() is a no-op when nothing is being tracked', () => {
    const controller = new TrackingController(dbFlightStore(db), sim)
    expect(() => controller.finish()).not.toThrow()
    expect(getFlight(db, flightId)?.status).toBe('planned')
  })

  describe('startFree (free-flight-tracking.md)', () => {
    let freeAircraftId: number

    beforeEach(() => {
      freeAircraftId = createAircraft(db, { registration: 'G-FREE', icaoType: 'C172' }).id
    })

    it('refuses to start without a live telemetry sample', () => {
      const controller = new TrackingController(dbFlightStore(db), sim)
      expect(() =>
        controller.startFree({
          aircraftId: freeAircraftId,
          depIcao: 'EGLL',
          arrIcao: 'ZZZZ',
          flightNumber: null
        })
      ).toThrow('Not connected')
    })

    it('creates the flight directly at active, with no planned stage, and starts tracking it', () => {
      sim.setLastTelemetry(telemetry({ fuelTotalKg: 3200, title: 'Cessna 172 Classic' }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      const newFlightId = controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })

      const created = getFlight(db, newFlightId)
      expect(created?.status).toBe('active')
      expect(created?.fuelOutKg).toBe(3200)
      expect(created?.ofpJson).toBeNull()
      expect(controller.getActive()).toEqual({ flightId: newFlightId, phase: 'preflight' })
    })

    it('gives the flight the uuid it was asked to (a second computer chose it)', () => {
      sim.setLastTelemetry(telemetry({ fuelTotalKg: 3200 }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      const id = controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null,
        uuid: 'chosen-by-the-mac'
      })
      expect(getFlightUuidById(db, id)).toBe('chosen-by-the-mac')
    })

    it('seeds phase detection from the current telemetry rather than always starting at preflight', () => {
      sim.setLastTelemetry(telemetry({ onGround: false, verticalSpeedMs: 0, groundSpeedMs: 120 }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      const newFlightId = controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })
      expect(controller.getActive()).toEqual({ flightId: newFlightId, phase: 'cruise' })
    })

    it('records off-block time immediately for a flight seeded already airborne, not waiting for a climb edge that will never come', () => {
      sim.setLastTelemetry(telemetry({ onGround: false, verticalSpeedMs: 0, groundSpeedMs: 120 }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      const newFlightId = controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })
      expect(getFlight(db, newFlightId)?.actualOffUtc).not.toBeNull()
    })

    describe('setDeparture (v1.1.2)', () => {
      function startFreeFlight(): { controller: TrackingController; id: number } {
        sim.setLastTelemetry(telemetry({}))
        const controller = new TrackingController(dbFlightStore(db), sim)
        const id = controller.startFree({
          aircraftId: freeAircraftId,
          depIcao: 'ZZZZ',
          arrIcao: 'ZZZZ',
          flightNumber: null
        })
        return { controller, id }
      }

      it('sets, normalises and clears the departure of the free flight being tracked', () => {
        const { controller, id } = startFreeFlight()
        controller.setDeparture(' vhhh ')
        expect(getFlight(db, id)?.depIcao).toBe('VHHH')
        controller.setDeparture(null)
        expect(getFlight(db, id)?.depIcao).toBe('ZZZZ')
      })

      it('rejects a bad code, and refuses with nothing tracked or for a planned flight', () => {
        const { controller, id } = startFreeFlight()
        expect(() => controller.setDeparture('nope!')).toThrow('not a valid airport code')
        expect(getFlight(db, id)?.depIcao).toBe('ZZZZ')
        expect(() => new TrackingController(dbFlightStore(db), sim).setDeparture('VHHH')).toThrow(
          'No flight is being tracked'
        )
        controller.stop()
        sim.setLastTelemetry(telemetry({}))
        const planned = new TrackingController(dbFlightStore(db), sim)
        planned.start(flightId)
        expect(() => planned.setDeparture('VHHH')).toThrow('flight plan')
      })
    })

    describe('setDestination (v1.1.1)', () => {
      function startFreeFlight(): { controller: TrackingController; id: number } {
        sim.setLastTelemetry(telemetry({}))
        const controller = new TrackingController(dbFlightStore(db), sim)
        const id = controller.startFree({
          aircraftId: freeAircraftId,
          depIcao: 'VHHH',
          arrIcao: 'ZZZZ',
          flightNumber: null
        })
        return { controller, id }
      }

      it('sets the destination of the free flight being tracked, normalised, and clears it back to ZZZZ', () => {
        const { controller, id } = startFreeFlight()
        controller.setDestination(' vhhx ')
        expect(getFlight(db, id)?.arrIcao).toBe('VHHX')
        controller.setDestination(null)
        expect(getFlight(db, id)?.arrIcao).toBe('ZZZZ')
        controller.setDestination('')
        expect(getFlight(db, id)?.arrIcao).toBe('ZZZZ')
      })

      it('rejects something that is not an airport code, leaving the flight untouched', () => {
        const { controller, id } = startFreeFlight()
        expect(() => controller.setDestination("X'; DROP TABLE flight;--")).toThrow(
          'not a valid airport code'
        )
        expect(() => controller.setDestination('A')).toThrow('not a valid airport code')
        expect(getFlight(db, id)?.arrIcao).toBe('ZZZZ')
      })

      it('refuses when nothing is being tracked, and for a planned (OFP) flight', () => {
        expect(() => new TrackingController(dbFlightStore(db), sim).setDestination('VHHH')).toThrow(
          'No flight is being tracked'
        )

        sim.setLastTelemetry(telemetry({}))
        const controller = new TrackingController(dbFlightStore(db), sim)
        controller.start(flightId) // a dispatched flight, not a free one
        expect(() => controller.setDestination('VHHH')).toThrow('flight plan')
      })

      it('still lets the real touchdown decide the arrival afterwards', () => {
        const { controller, id } = startFreeFlight()
        controller.setDestination('EGKK') // planned, but the touchdown below is at Heathrow
        const air = { engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 }
        sim.emit('telemetry', telemetry({ engineCombustion1: true }))
        sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
        for (let i = 0; i < 5; i++) sim.emit('telemetry', telemetry(air))
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -1.5 })
        )
        expect(getFlight(db, id)?.arrIcao).toBe('EGLL')
      })
    })

    describe('finishing keeps an arrival set after the last touchdown (v2-merge.md R12)', () => {
      const heathrow = { latitude: 51.4775, longitude: -0.4614 }
      const hongKong = { latitude: 22.308, longitude: 113.918 } // VHHH
      const kaiTak = { latitude: 22.3148, longitude: 114.2043, headingTrueDeg: 134 } // not in the vendored list

      function airborne(at: Partial<SimTelemetry>): void {
        const tick = {
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 90,
          verticalSpeedMs: 12,
          ...at
        }
        for (let i = 0; i < 5; i++) sim.emit('telemetry', telemetry(tick))
      }

      function touchDown(at: Partial<SimTelemetry>): void {
        const tick = { engineCombustion1: true, groundSpeedMs: 60, verticalSpeedMs: -1.5, ...at }
        sim.emit('telemetry', telemetry(tick))
      }

      /** A free flight that has taken off and touched down once at `at`, still tracked. */
      function landedFreeFlight(
        at: Partial<SimTelemetry>,
        resolveSimAirfield?: ConstructorParameters<typeof TrackingController>[2]
      ): { controller: TrackingController; id: number } {
        sim.setLastTelemetry(telemetry(at))
        const controller = new TrackingController(dbFlightStore(db), sim, resolveSimAirfield)
        const id = controller.startFree({
          aircraftId: freeAircraftId,
          depIcao: 'ZZZZ',
          arrIcao: 'ZZZZ',
          flightNumber: null
        })
        sim.emit('telemetry', telemetry({ engineCombustion1: true, ...at }))
        sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40, ...at }))
        airborne(at)
        touchDown(at)
        return { controller, id }
      }

      function finishAt(controller: TrackingController, at: Partial<SimTelemetry>): void {
        sim.setLastTelemetry(telemetry(at))
        controller.finish()
      }

      function simMatch(icao: string): SimAirfieldMatch {
        return {
          icao,
          runway: {
            icao,
            ident: '13',
            source: 'sim',
            lat: kaiTak.latitude,
            lon: kaiTak.longitude,
            headingTrueDeg: 134,
            lengthM: 3479,
            widthM: 50,
            displacedThresholdM: 0,
            elevationM: null,
            surface: null,
            aimingPointDistanceM: 400
          }
        }
      }

      /** A tick late enough after the last one to be stored as a track point (needs fake timers). */
      function recorded(at: Partial<SimTelemetry>): void {
        vi.advanceTimersByTime(60_000)
        sim.emit('telemetry', telemetry({ engineCombustion1: true, ...at }))
      }

      /** WingLog restarts: a new controller on a new sim connection, the flight still active. */
      function restart(id: number): TrackingController {
        sim = fakeSimConnectService()
        const after = new TrackingController(dbFlightStore(db), sim)
        after.resume(id)
        return after
      }

      it("keeps the pilot's correction", () => {
        const { controller, id } = landedFreeFlight(heathrow)
        controller.setDestination('EGKK')
        finishAt(controller, heathrow)
        expect(getFlight(db, id)?.arrIcao).toBe('EGKK')
      })

      it("keeps the pilot's correction when the flight finishes on its own at shutdown", () => {
        // Tracked from the descent, so the phase machine sees the landing and then the shutdown.
        const descending = {
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 90,
          verticalSpeedMs: -5
        }
        sim.setLastTelemetry(telemetry(descending))
        const controller = new TrackingController(dbFlightStore(db), sim)
        const id = controller.startFree({
          aircraftId: freeAircraftId,
          depIcao: 'ZZZZ',
          arrIcao: 'ZZZZ',
          flightNumber: null
        })
        airborne({ verticalSpeedMs: -5 })
        touchDown(heathrow)
        expect(listLandingsByFlight(db, id)).toHaveLength(1)
        controller.setDestination('EGKK')
        sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 10 }))
        sim.emit('telemetry', telemetry({ parkingBrakeOn: true }))
        expect(getFlight(db, id)?.status).toBe('completed')
        expect(getFlight(db, id)?.arrIcao).toBe('EGKK')
      })

      it("keeps the sim's answer for a field the vendored list doesn't know", async () => {
        const resolveSimAirfield = vi.fn().mockResolvedValue(simMatch('VHHX'))
        const { controller, id } = landedFreeFlight(kaiTak, resolveSimAirfield)
        await vi.waitFor(() => expect(getFlight(db, id)?.arrIcao).toBe('VHHX'))
        finishAt(controller, kaiTak)
        expect(getFlight(db, id)?.arrIcao).toBe('VHHX')
        expect(getLandingByFlight(db, id)?.icao).toBe('VHHX')
      })

      it('takes the field the aircraft has since moved to', () => {
        const { controller, id } = landedFreeFlight(heathrow)
        controller.setDestination('EGKK')
        finishAt(controller, hongKong)
        expect(getFlight(db, id)?.arrIcao).toBe('VHHH')
      })

      it('resolves the arrival from position after the pilot clears it', () => {
        const { controller, id } = landedFreeFlight(heathrow)
        controller.setDestination('EGKK')
        controller.setDestination(null)
        finishAt(controller, heathrow)
        expect(getFlight(db, id)?.arrIcao).toBe('EGLL')
      })

      it('forgets the correction at the next touchdown', () => {
        // Two fields within 5 NM of each other, so only the touchdown can tell them apart.
        const seaTac = { latitude: 47.449, longitude: -122.309 }
        const boeingField = { latitude: 47.53, longitude: -122.302 }
        const { controller, id } = landedFreeFlight(seaTac)
        controller.setDestination('EGKK')
        airborne(boeingField)
        touchDown(boeingField)
        expect(getFlight(db, id)?.arrIcao).toBe('KBFI')
        finishAt(controller, seaTac)
        expect(getFlight(db, id)?.arrIcao).toBe('KSEA')
      })

      it("keeps the pilot's correction over the sim's later answer", async () => {
        let answer: (match: SimAirfieldMatch) => void = () => {}
        const resolveSimAirfield = vi.fn(() => new Promise<SimAirfieldMatch>((resolve) => (answer = resolve)))
        const { controller, id } = landedFreeFlight(kaiTak, resolveSimAirfield)
        controller.setDestination('VHHX')
        answer(simMatch('ZZZ9'))
        await vi.waitFor(() => expect(getLandingByFlight(db, id)?.icao).toBe('ZZZ9'))
        expect(getFlight(db, id)?.arrIcao).toBe('VHHX')
      })

      it('treats a destination entered in the air after a touch-and-go as a plan', () => {
        const { controller, id } = landedFreeFlight(heathrow)
        airborne(heathrow)
        controller.setDestination('KJFK')
        finishAt(controller, { ...heathrow, onGround: false })
        expect(getFlight(db, id)?.arrIcao).toBe('EGLL')
      })

      it('still keeps the correction after a restart', () => {
        vi.useFakeTimers()
        const { controller, id } = landedFreeFlight(heathrow)
        controller.setDestination('EGKK')
        recorded(heathrow)
        finishAt(restart(id), heathrow)
        expect(getFlight(db, id)?.arrIcao).toBe('EGKK')
      })

      it('keeps a correction entered after a restart, before the sim has sent anything', () => {
        vi.useFakeTimers()
        const { id } = landedFreeFlight(heathrow)
        recorded(heathrow)
        const after = restart(id)
        after.setDestination('EGKK')
        finishAt(after, heathrow)
        expect(getFlight(db, id)?.arrIcao).toBe('EGKK')
      })

      it('keeps a correction after a landing made while WingLog was closed', () => {
        const inTheAir = { engineCombustion1: true, onGround: false, groundSpeedMs: 90 }
        sim.setLastTelemetry(telemetry(inTheAir))
        const before = new TrackingController(dbFlightStore(db), sim)
        const id = before.startFree({
          aircraftId: freeAircraftId,
          depIcao: 'ZZZZ',
          arrIcao: 'ZZZZ',
          flightNumber: null
        })
        sim.emit('telemetry', telemetry(inTheAir))
        const after = restart(id)
        sim.emit('telemetry', telemetry({ engineCombustion1: true }))
        after.setDestination('EGKK')
        finishAt(after, heathrow)
        expect(listLandingsByFlight(db, id)).toHaveLength(0)
        expect(getFlight(db, id)?.arrIcao).toBe('EGKK')
      })

      it('resolves the arrival again after a restart when WingLog closed in the air', () => {
        vi.useFakeTimers()
        const gatwick = { latitude: 51.1537, longitude: -0.1821 }
        const { id } = landedFreeFlight(heathrow) // a touch-and-go, then on to Gatwick
        recorded({ ...gatwick, onGround: false, groundSpeedMs: 70 })
        finishAt(restart(id), gatwick)
        expect(getFlight(db, id)?.arrIcao).toBe('EGKK')
      })
    })

    it('leaves off-block time unset for a flight seeded on the ground, same as a normal dispatched start', () => {
      sim.setLastTelemetry(telemetry({ onGround: true, groundSpeedMs: 0 }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      const newFlightId = controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })
      expect(getFlight(db, newFlightId)?.actualOffUtc).toBeNull()
    })

    it('remembers the title -> aircraft mapping so a later flight in the same add-on can resolve it', () => {
      sim.setLastTelemetry(telemetry({ title: 'FenixA320 IAE SL' }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })
      expect(getAircraftIdForTitle(db, 'FenixA320 IAE SL')).toBe(freeAircraftId)
    })

    it('leaves simTitle null on the flight row when a fleet aircraft is already linked at start', () => {
      sim.setLastTelemetry(telemetry({ title: 'FenixA320 IAE SL' }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      const newFlightId = controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })
      expect(getFlight(db, newFlightId)?.simTitle).toBeNull()
    })

    it('stores simTitle on the flight row when tracked with no linked aircraft, so Logbook can remember it later', () => {
      sim.setLastTelemetry(telemetry({ title: 'FenixA320 IAE SL' }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      const newFlightId = controller.startFree({
        aircraftId: null,
        simRegistration: 'G-TEST',
        simIcaoType: 'A20N',
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })
      expect(getFlight(db, newFlightId)?.simTitle).toBe('FenixA320 IAE SL')
    })

    it('resolves arrival from position at touchdown, overwriting the ZZZZ placeholder', () => {
      sim.setLastTelemetry(telemetry({ onGround: true, groundSpeedMs: 0 }))
      const controller = new TrackingController(dbFlightStore(db), sim)
      const newFlightId = controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'ZZZZ',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })

      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      for (let i = 0; i < 4; i++) {
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
        )
      }
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -1.5 })
      )

      // The default telemetry() fixture's lat/lon sits at real Heathrow coordinates.
      expect(getFlight(db, newFlightId)?.arrIcao).toBe('EGLL')
    })

    it("never overwrites a dispatched flight's filed arrival, even on a real touchdown elsewhere", () => {
      // The outer beforeEach's flightId files EGLL -> VHHH via the normal createFlight/
      // start() path, not startFree() — arrival resolution must stay off for it.
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      for (let i = 0; i < 4; i++) {
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
        )
      }
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -1.5 })
      )

      // Real telemetry position resolves to EGLL, but the filed arrival (VHHH) must survive.
      expect(getFlight(db, flightId)?.arrIcao).toBe('VHHH')
    })

    it('refuses to start a second free flight while one is already being tracked with real progress', () => {
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.startFree({
        aircraftId: freeAircraftId,
        depIcao: 'EGLL',
        arrIcao: 'ZZZZ',
        flightNumber: null
      })
      sim.emit('telemetry', telemetry({})) // first tick always persists a track_point

      expect(() =>
        controller.startFree({
          aircraftId: freeAircraftId,
          depIcao: 'EGLL',
          arrIcao: 'ZZZZ',
          flightNumber: null
        })
      ).toThrow('Already tracking flight')
    })
  })

  // Crash recovery: the app quit or crashed before this flight reached 'completed' or
  // 'abandoned', leaving its row 'active' with no in-memory recorder to match — simulated
  // here with two separate TrackingController/SimConnectService pairs sharing the same db,
  // the second standing in for the fresh process after a restart.
  describe('resume', () => {
    it('does nothing for a flight that is not active', () => {
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.resume(flightId)
      expect(controller.getActive()).toBeUndefined()
    })

    it('picks phase detection back up from the last persisted track point, not preflight', () => {
      // Fake timers, with a real gap between ticks: resume() reads phase off the last
      // *persisted* track point, not the recorder's own live in-memory phase (which dies
      // with the process) — each downsampled phase needs a real elapsed interval behind it
      // to actually get written, same as a live flight recording at less than 1Hz.
      vi.useFakeTimers()
      const sim1 = fakeSimConnectService()
      sim1.setLastTelemetry(telemetry({}))
      const original = new TrackingController(dbFlightStore(db), sim1)
      original.start(flightId)

      sim1.emit('telemetry', telemetry({ engineCombustion1: true }))
      vi.advanceTimersByTime(2_000)
      sim1.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      vi.advanceTimersByTime(2_000)
      sim1.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      vi.advanceTimersByTime(2_000)
      sim1.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      expect(original.getActive()?.phase).toBe('climb')
      expect(listTrackPoints(db, flightId).at(-1)?.phase).toBe('climb')

      // The old process is gone (neither stop() nor finish() ran, so the row stayed
      // 'active') — a fresh controller/sim pair stands in for the restarted app.
      const sim2 = fakeSimConnectService()
      const resumed = new TrackingController(dbFlightStore(db), sim2)
      resumed.resume(flightId)
      expect(resumed.getActive()).toEqual({ flightId, phase: 'climb' })

      // And it keeps advancing correctly from there — an aircraft that's actually
      // airborne isn't stuck waiting for an on-ground transition that will never come
      // (which is what starting fresh at 'preflight' would do).
      for (let i = 0; i < 12; i++) {
        sim2.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 230, verticalSpeedMs: 0.1 })
        )
      }
      expect(resumed.getActive()?.phase).toBe('cruise')
    })

    it('tags every point recorded after a resume with a new, incremented resumeSegment', () => {
      const sim1 = fakeSimConnectService()
      sim1.setLastTelemetry(telemetry({}))
      const original = new TrackingController(dbFlightStore(db), sim1)
      original.start(flightId)
      sim1.emit('telemetry', telemetry({ engineCombustion1: true }))
      expect(listTrackPoints(db, flightId).every((p) => p.resumeSegment === 0)).toBe(true)

      const sim2 = fakeSimConnectService()
      const resumed = new TrackingController(dbFlightStore(db), sim2)
      resumed.resume(flightId)
      sim2.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))

      const points = listTrackPoints(db, flightId)
      expect(points.slice(0, -1).every((p) => p.resumeSegment === 0)).toBe(true)
      expect(points.at(-1)?.resumeSegment).toBe(1)

      // A second resume in the same flight increments again, not just back to 1.
      const sim3 = fakeSimConnectService()
      const resumedAgain = new TrackingController(dbFlightStore(db), sim3)
      resumedAgain.resume(flightId)
      sim3.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      expect(listTrackPoints(db, flightId).at(-1)?.resumeSegment).toBe(2)
    })

    it('does not re-record off time or the fuel-out correction already locked in before the crash', () => {
      const sim1 = fakeSimConnectService()
      sim1.setLastTelemetry(telemetry({ fuelTotalKg: 9000 }))
      const original = new TrackingController(dbFlightStore(db), sim1)
      original.start(flightId)

      sim1.emit('telemetry', telemetry({ engineCombustion1: true, fuelTotalKg: 8500 }))
      sim1.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5, fuelTotalKg: 8400 }))
      sim1.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40, fuelTotalKg: 8300 }))
      sim1.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 90,
          verticalSpeedMs: 12,
          fuelTotalKg: 8200
        })
      )
      const offAtCrash = getFlight(db, flightId)?.actualOffUtc
      const fuelOutAtCrash = getFlight(db, flightId)?.fuelOutKg
      expect(offAtCrash).toBeTruthy()
      expect(fuelOutAtCrash).toBe(8400) // locked in at the first real ground movement

      const sim2 = fakeSimConnectService()
      const resumed = new TrackingController(dbFlightStore(db), sim2)
      resumed.resume(flightId)
      sim2.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 200,
          verticalSpeedMs: 0.1,
          fuelTotalKg: 8000
        })
      )

      expect(getFlight(db, flightId)?.actualOffUtc).toBe(offAtCrash)
      expect(getFlight(db, flightId)?.fuelOutKg).toBe(fuelOutAtCrash)
    })
  })

  // Phase 2 of winglog-backend's docs/plans/done/resume-track-cleanup.md — the actual
  // junk-exclusion pass, live-wired through checkForLiveJump/runTrackCleanup rather than
  // just the pure computeTrackCleanup function (resume-cleanup.test.ts covers that in
  // isolation).
  describe('resume-cleanup wiring', () => {
    it('excludes the spawn-then-fly-back junk live, as soon as a restore teleport resolves an open resume window', () => {
      vi.useFakeTimers()
      const sim1 = fakeSimConnectService()
      sim1.setLastTelemetry(telemetry({}))
      const original = new TrackingController(dbFlightStore(db), sim1)
      original.start(flightId)
      sim1.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 100,
          latitude: 51.4775,
          longitude: -0.4614
        })
      )

      const sim2 = fakeSimConnectService()
      const resumed = new TrackingController(dbFlightStore(db), sim2)
      const updates: number[][] = []
      resumed.on('pointsUpdated', (points) => updates.push(points.map((p) => p.id)))
      resumed.resume(flightId)

      // Spawn point, far from the anchor — opens the resume window (Phase 1's boundary).
      vi.advanceTimersByTime(5_000)
      sim2.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 100,
          latitude: 52,
          longitude: 0
        })
      )
      // The restore tool's teleport: instantly back near the anchor.
      vi.advanceTimersByTime(5_000)
      sim2.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 100,
          latitude: 51.4776,
          longitude: -0.4613
        })
      )

      const points = listTrackPoints(db, flightId)
      const spawn = points.find((p) => p.resumeSegment === 1 && p.latitude === 52)
      expect(spawn?.excludedReason).toBe('resume-spurious')
      const reentry = points.find((p) => p.latitude === 51.4776)
      expect(reentry?.excludedReason).toBeNull()
      expect(updates.flat()).toEqual([spawn?.id])
    })

    it('retags the far side of a mid-flight teleport with a new segment, live, even with no resume window open', () => {
      vi.useFakeTimers()
      const sim = fakeSimConnectService()
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)
      const updates: number[][] = []
      controller.on('pointsUpdated', (points) => updates.push(points.map((p) => p.id)))

      sim.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 100,
          latitude: 51.4775,
          longitude: -0.4614
        })
      )
      vi.advanceTimersByTime(5_000)
      sim.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 100,
          latitude: 51.478,
          longitude: -0.462
        })
      )
      // A payware aircraft's own save-state/reload feature teleports the aircraft — no
      // resume() anywhere near this, matching the real flight 193 iniBuilds A350 case
      // (resume-track-cleanup.md).
      vi.advanceTimersByTime(5_000)
      sim.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 100,
          latitude: 10,
          longitude: 10
        })
      )
      vi.advanceTimersByTime(5_000)
      sim.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 100,
          latitude: 10.001,
          longitude: 10.001
        })
      )

      const points = listTrackPoints(db, flightId)
      expect(points.every((p) => p.excludedReason === null)).toBe(true)
      const teleportedSegment = points.find((p) => p.latitude === 10)?.resumeSegment
      expect(teleportedSegment).toBeDefined()
      expect(teleportedSegment).not.toBe(0)
      expect(points.find((p) => p.latitude === 10.001)?.resumeSegment).toBe(teleportedSegment)
      expect(points.find((p) => p.latitude === 51.478)?.resumeSegment).toBe(0)
      expect(updates.flat().length).toBeGreaterThan(0)
    })

    it('also runs as a backstop at flight completion, for a jump this process never live-observed', () => {
      // Seeded directly via createTrackPoint rather than telemetry ticks, so
      // checkForLiveJump never sees any of it — stands in for data this exact process
      // didn't record live (e.g. a plain restart of the recorder without going through
      // resume(), or a flight recorded before Phase 2 existed at all). finish()'s own
      // runTrackCleanup call is the only thing that can catch this.
      const sim = fakeSimConnectService()
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      function seed(tsUtc: string, latitude: number, longitude: number): void {
        createTrackPoint(db, {
          flightId,
          tsUtc,
          latitude,
          longitude,
          altitudeM: 10000,
          pressureAltitudeM: null,
          altitudeAglM: 9900,
          indicatedAirspeedMs: 200,
          machSpeed: 0.6,
          groundSpeedMs: 200,
          verticalSpeedMs: 0,
          headingTrueDeg: 90,
          pitchDeg: 2,
          bankDeg: 0,
          phase: 'cruise',
          onGround: false,
          fuelKg: 8000,
          gForce: 1,
          windSpeedMs: 0,
          windDirectionDeg: 0,
          resumeSegment: 0,
          simRate: 1,
          excludedReason: null
        })
      }
      seed('2026-09-13T12:00:00.000Z', 0, 0)
      seed('2026-09-13T12:00:05.000Z', 20, 20)
      seed('2026-09-13T12:00:10.000Z', 20.001, 20.001)

      controller.finish()

      const points = listTrackPoints(db, flightId)
      expect(points.every((p) => p.excludedReason === null)).toBe(true)
      const teleportedSegment = points.find((p) => p.latitude === 20)?.resumeSegment
      expect(teleportedSegment).toBeDefined()
      expect(teleportedSegment).not.toBe(0)
      expect(points.find((p) => p.latitude === 20.001)?.resumeSegment).toBe(teleportedSegment)
      expect(points.find((p) => p.latitude === 0)?.resumeSegment).toBe(0)
    })
  })

  // winglog-backend's docs/plans/multiple-landings.md — touchdown detection moved off
  // the phase machine's descent -> landing edge (which has real holes for circuit flying)
  // onto the raw telemetry.onGround transition directly.
  describe('multiple landings', () => {
    it("captures a touchdown even while the phase machine is still in 'climb' (a tight circuit that never reaches descent)", () => {
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      expect(controller.getActive()?.phase).toBe('climb')

      // A handful more airborne samples, still climbing hard — enough to clear the
      // airborne hysteresis, nowhere near LEVEL_SUSTAIN_SAMPLES (10), so the phase machine
      // never reaches 'cruise' let alone 'descent'/'landing'.
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )

      // Touches back down — a tight circuit.
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -1.5 })
      )

      expect(controller.getActive()?.phase).toBe('climb') // the phase machine itself never noticed
      expect(getFlight(db, flightId)?.actualOnUtc).toBeTruthy()
      const landings = listLandingsByFlight(db, flightId)
      expect(landings).toHaveLength(1)
      expect(landings[0].seq).toBe(1)
    })

    it('gives a second real touchdown its own row with the next seq, not overwriting the first', () => {
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      for (let i = 0; i < 4; i++) {
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
        )
      }
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -1.5 })
      )
      expect(listLandingsByFlight(db, flightId)).toHaveLength(1)

      // A touch-and-go: back into the air, well clear of the hysteresis, then down again —
      // the last airborne tick's verticalSpeedMs is what buildLandingRecord actually
      // stores (it reads the pre-touchdown sample, not the touchdown tick itself; see
      // landing-capture.ts's own doc comment).
      for (let i = 0; i < 32; i++) {
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 10 })
        )
      }
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 65, verticalSpeedMs: -2.1 })
      )
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 55, verticalSpeedMs: -0.9 })
      )

      const landings = listLandingsByFlight(db, flightId)
      expect(landings.map((l) => l.seq)).toEqual([1, 2])
      expect(landings[1].verticalSpeedMs).toBe(-2.1)
    })

    it('does not count a rollout bounce (too few airborne samples) as a second landing', () => {
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      for (let i = 0; i < 4; i++) {
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
        )
      }
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -1.5 })
      )
      expect(listLandingsByFlight(db, flightId)).toHaveLength(1)

      // Gear-compression bounce: airborne for just one sample, well under
      // MIN_AIRBORNE_SAMPLES_FOR_NEW_TOUCHDOWN (3) — must not register as landing #2.
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 58, verticalSpeedMs: -0.2 })
      )
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 56, verticalSpeedMs: -0.1 })
      )

      expect(listLandingsByFlight(db, flightId)).toHaveLength(1)
    })

    it('does not count the sim loading the aircraft in at the gate as a landing', () => {
      // Flight 253 at ZJSY, from its capture: parked, the sim reported off the ground for 16 s while loading, then again for
      // a second when the aircraft was set back down; speed zero throughout. Both were logged as landings.
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      const parked = { groundSpeedMs: 0, indicatedAirspeedMs: 0, verticalSpeedMs: 0, altitudeAglM: 3.18 }
      sim.emit('telemetry', telemetry({ ...parked, onGround: true }))
      for (let i = 0; i < 16; i++) sim.emit('telemetry', telemetry({ ...parked, onGround: false, gForce: 0 }))
      sim.emit('telemetry', telemetry({ ...parked, onGround: true }))
      for (let i = 0; i < 4; i++) {
        sim.emit('telemetry', telemetry({ ...parked, onGround: false, groundSpeedMs: 0.004, gForce: 0.53 }))
      }
      sim.emit('telemetry', telemetry({ ...parked, onGround: true, altitudeAglM: 2.78 }))

      expect(listLandingsByFlight(db, flightId)).toHaveLength(0)
      expect(getFlight(db, flightId)?.actualOnUtc).toBeFalsy()
    })

    it("resolves each landing's own icao from touchdown position, not assumed to be the flight's filed arrival", () => {
      // The default flight fixture (beforeEach) files EGLL -> VHHH, but every telemetry
      // sample here sits at real Heathrow coordinates — the touchdown should resolve to
      // EGLL from position, not fall back to the filed (and wrong) VHHH.
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      for (let i = 0; i < 4; i++) {
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
        )
      }
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -1.5 })
      )

      expect(getLandingByFlight(db, flightId)?.icao).toBe('EGLL')
    })

    it("falls back to the flight's filed arrival when no vendored airport is in range of the touchdown", () => {
      sim.setLastTelemetry(telemetry({ latitude: 10, longitude: -160 })) // open Pacific
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      sim.emit('telemetry', telemetry({ engineCombustion1: true, latitude: 10, longitude: -160 }))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, groundSpeedMs: 5, latitude: 10, longitude: -160 })
      )
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, groundSpeedMs: 40, latitude: 10, longitude: -160 })
      )
      sim.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 90,
          verticalSpeedMs: 12,
          latitude: 10,
          longitude: -160
        })
      )
      for (let i = 0; i < 4; i++) {
        sim.emit(
          'telemetry',
          telemetry({
            engineCombustion1: true,
            onGround: false,
            groundSpeedMs: 90,
            verticalSpeedMs: 12,
            latitude: 10,
            longitude: -160
          })
        )
      }
      sim.emit(
        'telemetry',
        telemetry({
          engineCombustion1: true,
          onGround: true,
          groundSpeedMs: 60,
          verticalSpeedMs: -1.5,
          latitude: 10,
          longitude: -160
        })
      )

      expect(getLandingByFlight(db, flightId)?.icao).toBe('VHHH') // flight.arrIcao fallback
    })

    describe('sim airfield upgrade (landing-airfield-from-sim.md)', () => {
      const pos = { latitude: 22.3148, longitude: 114.2043 } // Kai Tak: not in the vendored list

      function flyCircuit(controller: TrackingController, overrides: Partial<SimTelemetry>): void {
        sim.setLastTelemetry(telemetry({ ...overrides }))
        controller.start(flightId)
        const air = {
          engineCombustion1: true,
          onGround: false,
          groundSpeedMs: 90,
          verticalSpeedMs: 12,
          ...overrides
        }
        sim.emit('telemetry', telemetry({ engineCombustion1: true, ...overrides }))
        sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40, ...overrides }))
        for (let i = 0; i < 5; i++) sim.emit('telemetry', telemetry(air))
        sim.emit(
          'telemetry',
          telemetry({
            engineCombustion1: true,
            onGround: true,
            groundSpeedMs: 60,
            verticalSpeedMs: -1.5,
            ...overrides
          })
        )
      }

      const kaiTakRunway = {
        icao: 'VHHX',
        ident: '13',
        lat: pos.latitude,
        lon: pos.longitude,
        headingTrueDeg: 134,
        lengthM: 3479,
        widthM: 50,
        displacedThresholdM: 0,
        elevationM: null,
        surface: null,
        aimingPointDistanceM: 400
      }

      it("replaces a heliport/unknown attribution with the sim's airfield and runway once it answers", async () => {
        const resolveSimAirfield = vi.fn().mockResolvedValue({ icao: 'VHHX', runway: kaiTakRunway })
        const controller = new TrackingController(dbFlightStore(db), sim, resolveSimAirfield)
        flyCircuit(controller, { ...pos, headingTrueDeg: 134 })

        // Recorded straight away from vendored data (no runway there)...
        expect(getLandingByFlight(db, flightId)?.runwayIdent).toBeNull()
        await vi.waitFor(() => expect(getLandingByFlight(db, flightId)?.icao).toBe('VHHX'))
        const landing = getLandingByFlight(db, flightId)
        expect(landing?.runwayIdent).toBe('13')
        expect(landing?.distanceFromThresholdM).not.toBeNull()
        expect(resolveSimAirfield).toHaveBeenCalledWith(pos.latitude, pos.longitude, 134)
        expect(listLandingsByFlight(db, flightId)).toHaveLength(1)
      })

      it('keeps the vendored record when the sim has no answer or fails', async () => {
        const resolveSimAirfield = vi.fn().mockResolvedValueOnce(null)
        const controller = new TrackingController(dbFlightStore(db), sim, resolveSimAirfield)
        flyCircuit(controller, { ...pos, headingTrueDeg: 134 })
        await vi.waitFor(() => expect(resolveSimAirfield).toHaveBeenCalled())
        expect(getLandingByFlight(db, flightId)?.runwayIdent).toBeNull()
        expect(getLandingByFlight(db, flightId)?.icao).toBe('HK07') // the vendored heliport fallback — the very case this feature exists for
      })

      it('survives a rejecting resolver', async () => {
        const resolveSimAirfield = vi.fn().mockRejectedValue(new Error('no sim'))
        const controller = new TrackingController(dbFlightStore(db), sim, resolveSimAirfield)
        flyCircuit(controller, { ...pos, headingTrueDeg: 134 })
        await vi.waitFor(() => expect(resolveSimAirfield).toHaveBeenCalled())
        expect(listLandingsByFlight(db, flightId)).toHaveLength(1)
      })

      it('does not ask the sim when the vendored data already resolved a runway', () => {
        const resolveSimAirfield = vi.fn()
        const controller = new TrackingController(dbFlightStore(db), sim, resolveSimAirfield)
        // Heathrow's 27L threshold area, heading 270: vendored runway lookup succeeds.
        flyCircuit(controller, { latitude: 51.4775, longitude: -0.4614, headingTrueDeg: 270 })
        expect(getLandingByFlight(db, flightId)?.runwayIdent).not.toBeNull()
        expect(resolveSimAirfield).not.toHaveBeenCalled()
      })
    })

    it('makes actual_on_utc last-wins, spanning first liftoff to the final touchdown', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-09-01T12:00:00.000Z'))
      sim.setLastTelemetry(telemetry({}))
      const controller = new TrackingController(dbFlightStore(db), sim)
      controller.start(flightId)

      vi.setSystemTime(new Date('2026-09-01T12:01:00.000Z'))
      sim.emit('telemetry', telemetry({ engineCombustion1: true }))
      vi.setSystemTime(new Date('2026-09-01T12:02:00.000Z'))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 5 }))
      vi.setSystemTime(new Date('2026-09-01T12:03:00.000Z'))
      sim.emit('telemetry', telemetry({ engineCombustion1: true, groundSpeedMs: 40 }))
      vi.setSystemTime(new Date('2026-09-01T12:10:00.000Z'))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
      )
      expect(getFlight(db, flightId)?.actualOffUtc).toBe('2026-09-01T12:10:00.000Z')

      for (let i = 0; i < 4; i++) {
        vi.advanceTimersByTime(1_000)
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 12 })
        )
      }
      // Landing #1 — a touch-and-go, not the flight's actual end.
      vi.setSystemTime(new Date('2026-09-01T12:20:00.000Z'))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 60, verticalSpeedMs: -1.5 })
      )
      expect(getFlight(db, flightId)?.actualOnUtc).toBe('2026-09-01T12:20:00.000Z')

      for (let i = 0; i < 4; i++) {
        vi.advanceTimersByTime(1_000)
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, onGround: false, groundSpeedMs: 90, verticalSpeedMs: 10 })
        )
      }
      // Landing #2 — the real, final touchdown, ten minutes later.
      vi.setSystemTime(new Date('2026-09-01T12:30:00.000Z'))
      sim.emit(
        'telemetry',
        telemetry({ engineCombustion1: true, onGround: true, groundSpeedMs: 55, verticalSpeedMs: -2.1 })
      )

      // actual_on_utc reflects the *last* touchdown, not the first.
      expect(getFlight(db, flightId)?.actualOnUtc).toBe('2026-09-01T12:30:00.000Z')
      vi.useRealTimers()
    })
  })
})

describe('TrackingController lifecycle events (dev build diagnostics)', () => {
  let db: WingLogDb
  let sim: ReturnType<typeof fakeSimConnectService>
  let flightId: number

  beforeEach(() => {
    const created = createDb(':memory:')
    migrate(created.db, { migrationsFolder: 'drizzle' })
    db = created.db
    sim = fakeSimConnectService()
    const aircraftId = createAircraft(db, { registration: 'G-ABCD', icaoType: 'A320' }).id
    flightId = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' }).id
  })

  it('emits started when tracking starts and stopped when it is cancelled', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    const events: string[] = []
    controller.on('started', (id) => events.push(`started ${id}`))
    controller.on('stopped', (id) => events.push(`stopped ${id}`))

    controller.start(flightId)
    controller.stop()

    expect(events).toEqual([`started ${flightId}`, `stopped ${flightId}`])
  })

  it('emits started for a free flight too', () => {
    const freeAircraftId = createAircraft(db, { registration: 'G-FREE', icaoType: 'C172' }).id
    sim.setLastTelemetry(telemetry({ title: 'Cessna 172 Classic' }))
    const controller = new TrackingController(dbFlightStore(db), sim)
    const started: number[] = []
    controller.on('started', (id) => started.push(id))

    const id = controller.startFree({
      aircraftId: freeAircraftId,
      depIcao: 'EGLL',
      arrIcao: 'ZZZZ',
      flightNumber: null
    })

    expect(started).toEqual([id])
  })

  it('emits phaseChanged with the tick that moved the phase, and nothing for a tick that did not', () => {
    sim.setLastTelemetry(telemetry({}))
    const controller = new TrackingController(dbFlightStore(db), sim)
    const changes: { from: string; to: string; engine: boolean }[] = []
    controller.on('phaseChanged', ({ from, to, telemetry: t }) =>
      changes.push({ from, to, engine: t.engineCombustion1 })
    )
    controller.start(flightId)

    sim.emit('telemetry', telemetry({ parkingBrakeOn: true }))
    sim.emit('telemetry', telemetry({ engineCombustion1: true, parkingBrakeOn: true }))

    expect(changes).toEqual([{ from: 'preflight', to: 'pushback', engine: true }])
  })

  describe('when the database refuses writes (a full disk, 2026-10-16)', () => {
    /** Ticks a flight on the ground every 10 s of fake time. */
    function tick(count: number, first = 0): void {
      for (let n = first; n < first + count; n += 1) {
        vi.setSystemTime(new Date(Date.UTC(2026, 9, 15, 23, 0, 0) + n * 10_000))
        sim.emit(
          'telemetry',
          telemetry({ engineCombustion1: true, parkingBrakeOn: false, latitude: 51 + n * 0.001 })
        )
      }
    }

    function run(failBetween: [number, number] | null): number[] {
      vi.useFakeTimers()
      sim.setLastTelemetry(telemetry({}))
      let calls = 0
      const store = dbFlightStore(db)
      const real = store.addTrackPoint
      const failing = {
        ...store,
        addTrackPoint: (point: Parameters<typeof real>[0]) => {
          calls += 1
          if (failBetween && calls >= failBetween[0] && calls <= failBetween[1]) {
            throw new Error('SqliteError: database or disk is full')
          }
          return real(point)
        }
      }
      const controller = new TrackingController(failing, sim)
      const warn = vi.spyOn(logger, 'error').mockImplementation(() => {})
      controller.start(flightId)
      expect(() => tick(40)).not.toThrow()
      warn.mockRestore()
      return listTrackPoints(db, flightId).map((p) => p.latitude)
    }

    it('never throws into the sim, and the track still ends up complete and in order once writes work again', () => {
      const healthy = run(null)
      expect(healthy.length).toBeGreaterThan(5)

      // A fresh database for the second run.
      const created = createDb(':memory:')
      migrate(created.db, { migrationsFolder: 'drizzle' })
      db = created.db
      const aircraftId = createAircraft(db, { registration: 'G-WXYZ', icaoType: 'A320' }).id
      flightId = createFlight(db, { aircraftId, depIcao: 'EGLL', arrIcao: 'VHHH' }).id
      sim = fakeSimConnectService()

      const afterFailure = run([3, 12])
      expect(afterFailure).toEqual(healthy)
    })

    it('says so in the log once a minute, not once per sample', () => {
      vi.useFakeTimers()
      sim.setLastTelemetry(telemetry({}))
      const store = dbFlightStore(db)
      const controller = new TrackingController(
        {
          ...store,
          addTrackPoint: () => {
            throw new Error('SqliteError: database or disk is full')
          }
        },
        sim
      )
      const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
      controller.start(flightId)
      expect(() => tick(30)).not.toThrow()
      // 30 samples over 290 s of fake time: the first, then one a minute.
      expect(error).toHaveBeenCalledTimes(5)
      expect(error.mock.calls[0][0]).toContain('database or disk is full')
      expect(listTrackPoints(db, flightId)).toHaveLength(0)
      error.mockRestore()
    })

    it('tells the rest of the app when saving starts failing and when it works again, once each', () => {
      vi.useFakeTimers()
      sim.setLastTelemetry(telemetry({}))
      const store = dbFlightStore(db)
      let failing = true
      const controller = new TrackingController(
        {
          ...store,
          addTrackPoint: (point) => {
            if (failing) throw new Error('SqliteError: database or disk is full')
            return store.addTrackPoint(point)
          }
        },
        sim
      )
      const problems: boolean[] = []
      controller.on('storageProblem', (value) => problems.push(value))
      const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
      vi.spyOn(logger, 'warn').mockImplementation(() => {})
      controller.start(flightId)
      tick(10)
      expect(problems).toEqual([true])

      failing = false
      tick(5, 10)
      expect(problems).toEqual([true, false])
      error.mockRestore()
    })

    it('keeps tracking when a step other than the point write throws', () => {
      vi.useFakeTimers()
      sim.setLastTelemetry(telemetry({}))
      const store = dbFlightStore(db)
      const controller = new TrackingController(
        {
          ...store,
          finalizeFuelOut: () => {
            throw new Error('SqliteError: database or disk is full')
          }
        },
        sim
      )
      const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
      controller.start(flightId)
      expect(() => tick(20)).not.toThrow()
      expect(listTrackPoints(db, flightId).length).toBeGreaterThan(0)
      error.mockRestore()
    })
  })
})
