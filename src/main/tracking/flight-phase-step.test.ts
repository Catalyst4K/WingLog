import { describe, expect, it } from 'vitest'
import type { SimTelemetry } from '@shared/ipc'
import {
  INITIAL_PHASE_STATE,
  buildTrackPoint,
  stepPhase,
  type PhaseSettings,
  type PhaseState
} from './flight-phase-step'

/** On the ground, stopped, engines off. */
function telemetry(overrides: Partial<SimTelemetry> = {}): SimTelemetry {
  return {
    latitude: 51.47,
    longitude: -0.45,
    altitudeM: 25,
    pressureAltitudeM: 25,
    altitudeAglM: 0,
    verticalSpeedMs: 0,
    indicatedAirspeedMs: 0,
    machSpeed: 0,
    groundSpeedMs: 0,
    headingTrueDeg: 270,
    pitchDeg: 0,
    bankDeg: 0,
    onGround: true,
    gForce: 1,
    fuelTotalKg: 5000,
    windSpeedMs: 0,
    windDirectionDeg: 0,
    engineCombustion1: false,
    parkingBrakeOn: false,
    simRate: 1,
    slewActive: false,
    ...overrides
  } as SimTelemetry
}

const SETTINGS: PhaseSettings = {
  paused: false,
  autoShutdown: true,
  runwayCheck: () => null,
  nearestAirport: () => null,
  boxEpisodeAtMs: null,
  approachFixes: () => null
}
const T0 = Date.UTC(2026, 9, 1, 12, 0, 0)

/** Runs ticks one second apart, returning the state after each. */
function run(
  from: PhaseState,
  ticks: Partial<SimTelemetry>[],
  settings: PhaseSettings = SETTINGS
): PhaseState[] {
  const states: PhaseState[] = []
  let state = from
  for (const [i, tick] of ticks.entries()) {
    state = stepPhase(state, telemetry(tick), T0 + i * 1000, settings).state
    states.push(state)
  }
  return states
}

describe('stepPhase', () => {
  it('goes from preflight to pushback on movement or an engine running, and to taxi at taxi speed', () => {
    const [moved] = run(INITIAL_PHASE_STATE, [{ groundSpeedMs: 1 }])
    expect(moved?.phase).toBe('pushback')
    const [engine] = run(INITIAL_PHASE_STATE, [{ engineCombustion1: true }])
    expect(engine?.phase).toBe('pushback')
    const [taxi] = run({ ...INITIAL_PHASE_STATE, phase: 'pushback' }, [{ groundSpeedMs: 3 }])
    expect(taxi?.phase).toBe('taxi')
  })

  it('takes a fast taxi for the takeoff roll only where a runway is, or none is known', () => {
    const taxi: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'taxi' }
    const fast = [{ groundSpeedMs: 25 }]
    expect(run(taxi, fast)[0]?.phase).toBe('takeoff')
    expect(run(taxi, fast, { ...SETTINGS, runwayCheck: () => true })[0]?.phase).toBe('takeoff')
    expect(run(taxi, fast, { ...SETTINGS, runwayCheck: () => false })[0]?.phase).toBe('taxi')
  })

  it('does not take a rollout speed blip after landing for a second takeoff roll', () => {
    const landed: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'taxi', hasLanded: true }
    expect(run(landed, [{ groundSpeedMs: 25 }])[0]?.phase).toBe('taxi')
  })

  it('leaves climb for cruise after ten level samples, and cruise for descent after thirty descending ones', () => {
    const level = Array.from({ length: 10 }, () => ({ onGround: false, verticalSpeedMs: 0 }))
    const climb: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'climb' }
    expect(run(climb, level.slice(0, 9)).at(-1)?.phase).toBe('climb')
    expect(run(climb, level).at(-1)?.phase).toBe('cruise')
    const down = Array.from({ length: 30 }, () => ({ onGround: false, verticalSpeedMs: -3 }))
    const cruise: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'cruise' }
    expect(run(cruise, down.slice(0, 29)).at(-1)?.phase).toBe('cruise')
    expect(run(cruise, down).at(-1)?.phase).toBe('descent')
  })

  it('does not read an autopilot hunting around its level as a descent (flight 236, A380)', () => {
    const cruise: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'cruise' }
    // Twenty seconds at about -300 fpm, then level again: a dip, not a descent.
    const dip = [
      ...Array.from({ length: 20 }, () => ({ onGround: false, verticalSpeedMs: -1.5 })),
      ...Array.from({ length: 20 }, () => ({ onGround: false, verticalSpeedMs: 0 }))
    ]
    expect(run(cruise, dip).every((r) => r.phase === 'cruise')).toBe(true)
  })

  describe('back to climb from cruise on a sustained climb (flight-447-notes D1; flight 447, A380, WSSS-EGLL, 2026-12-03)', () => {
    // Flight 447's own vertical speeds (m/s), one a second, from its capture.
    const airborne = (vs: number[]): Partial<SimTelemetry>[] =>
      vs.map((v) => ({ onGround: false, verticalSpeedMs: v }))
    const phasesOf = (states: PhaseState[]): string[] =>
      states.map((r) => r.phase).filter((p, i, all) => i === 0 || p !== all[i - 1])
    // Levelling at 16,989 ft for 20 s (cleared to 17,000), then the climb on to 34,000 ft.
    const LEVEL_OFF_AT_17000 = [
      2.02, 1.84, 1.73, 1.66, 1.54, 1.39, 1.24, 1.08, 0.93, 0.82, 0.69, 0.44, 0.14, -0.06, -0.15, -0.16,
      -0.18, -0.21, -0.22, -0.22, -0.13, 0.07, 0.24, 0.26, 0.06, -0.16, -0.26, -0.21, -0.04
    ]
    const CLIMB_ON_TO_34000 = [
      0.2, 0.48, 0.79, 1.11, 1.41, 1.64, 1.85, 2.03, 2.21, 2.36, 2.52, 2.68, 2.86, 3.07, 3.34, 3.61, 3.88,
      4.14, 4.42, 4.77, 5.18, 5.54, 5.86, 6.14, 6.4, 6.64, 6.87, 7.07, 7.24, 7.4, 7.57, 7.72, 7.85, 7.97,
      8.08, 8.18, 8.27, 8.31, 8.34, 8.38, 8.42, 8.4, 8.36
    ]
    // The step climb from 34,000 to 36,000 ft at BIGVA, the whole of it, and the level-off at 36,000.
    const STEP_TO_36000 = [
      0.07, 0.15, 0.3, 0.5, 0.79, 1.1, 1.45, 1.76, 2.03, 2.33, 2.62, 2.92, 3.2, 3.47, 3.72, 3.96, 4.2, 4.49,
      4.78, 5.09, 5.37, 5.65, 5.89, 6.12, 6.35, 6.55, 6.73, 6.88, 7.04, 7.18, 7.31, 7.42, 7.49, 7.51, 7.53,
      7.55, 7.56, 7.56, 7.55, 7.5, 7.45, 7.41, 7.4, 7.38, 7.34, 7.3, 7.26, 7.21, 7.15, 7.09, 7.02, 6.95, 6.88,
      6.85, 6.82, 6.77, 6.73, 6.69, 6.66, 6.64, 6.64, 6.64, 6.63, 6.61, 6.6, 6.6, 6.6, 6.59, 6.58, 6.63, 6.78,
      7.06, 7.42, 7.84, 8.29, 8.73, 9.15, 9.52, 9.82, 10.08, 10.28, 10.41, 10.28, 9.91, 9.52, 9.13, 8.86,
      8.55, 8.21, 7.85, 7.47, 7.07, 6.67, 6.3, 5.9, 5.5, 5.11, 4.76, 4.42, 4.06, 3.62, 3.13, 2.66, 2.24, 1.91,
      1.76, 1.67, 1.53, 1.32, 1.11, 0.92, 0.77, 0.62, 0.47, 0.3, 0.17, 0.08, 0.04, 0.01, -0.03, -0.06, -0.08,
      -0.1, -0.11, -0.09, -0.08
    ]
    // The first 38 s of the steps to 38,000 (VELDT) and 40,000 ft (EVGEG), and the last 17 s of each, level at the new level.
    const STEP_TO_38000 = [
      0.3, 0.58, 0.86, 1.26, 1.82, 2.38, 2.78, 3.12, 3.41, 3.54, 3.52, 3.44, 3.39, 3.44, 3.6, 3.82, 4.1, 4.45,
      4.83, 5.23, 5.61, 5.96, 6.27, 6.52, 6.77, 6.97, 7.1, 7.18, 7.23, 7.28, 7.31, 7.34, 7.37, 7.39, 7.39,
      7.37, 7.33, 7.31
    ]
    const LEVEL_AT_38000 = [
      1.71, 1.44, 1.12, 0.81, 0.58, 0.43, 0.35, 0.28, 0.22, 0.21, 0.16, 0.11, 0.07, 0.04, 0.06, 0.08, 0.07
    ]
    const STEP_TO_40000 = [
      0.43, 0.6, 0.84, 1.14, 1.47, 1.75, 1.97, 2.19, 2.43, 2.65, 2.89, 3.14, 3.4, 3.66, 3.93, 4.2, 4.45, 4.69,
      4.93, 5.15, 5.36, 5.55, 5.74, 5.91, 6.06, 6.2, 6.29, 6.37, 6.45, 6.52, 6.57, 6.61, 6.63, 6.64, 6.64,
      6.65, 6.63, 6.59
    ]
    const LEVEL_AT_40000 = [
      1.44, 1.28, 1.12, 0.99, 0.87, 0.7, 0.48, 0.27, 0.1, 0.0, -0.05, -0.07, -0.08, -0.1, -0.13, -0.14, -0.14
    ]
    // The autopilot holding FL380: the longest it stayed above +200 fpm on flight 447 (7 s).
    const HUNTING_AT_38000 = [
      -2.81, -1.87, -0.9, 0.02, 0.89, 1.7, 2.41, 2.73, 2.6, 2.19, 1.72, 1.27, 0.79, 0.29, -0.1, -0.27, -0.42
    ]
    const CRUISE: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'cruise' }

    it('reads the 20 s level-off at 17,000 ft as cruise, then the climb on to 34,000 ft as climb again after 30 s above 200 fpm', () => {
      const states = run(
        { ...INITIAL_PHASE_STATE, phase: 'climb' },
        airborne([...LEVEL_OFF_AT_17000, ...CLIMB_ON_TO_34000])
      )
      expect(phasesOf(states)).toEqual(['climb', 'cruise', 'climb'])
      // 1.11 m/s is the first sample over 1.0 (index 3 of the climb on); the 30th in a row is 29 s later.
      const climbAt = LEVEL_OFF_AT_17000.length + 3 + 29
      expect(states[climbAt - 1]?.phase).toBe('cruise')
      expect(states[climbAt]?.phase).toBe('climb')
    })

    it('shows each step climb (to 36,000, 38,000 and 40,000 ft) as climb, and cruise once level again', () => {
      expect(phasesOf(run(CRUISE, airborne(STEP_TO_36000)))).toEqual(['cruise', 'climb', 'cruise'])
      expect(phasesOf(run(CRUISE, airborne([...STEP_TO_38000, ...LEVEL_AT_38000])))).toEqual([
        'cruise',
        'climb',
        'cruise'
      ])
      expect(phasesOf(run(CRUISE, airborne([...STEP_TO_40000, ...LEVEL_AT_40000])))).toEqual([
        'cruise',
        'climb',
        'cruise'
      ])
    })

    it('does not read the autopilot hunting around its level as a climb', () => {
      expect(run(CRUISE, airborne(HUNTING_AT_38000)).every((r) => r.phase === 'cruise')).toBe(true)
    })

    it('goes to descent from a step climb that turns into a descent, as from cruise; an initial climb keeps its own ways out', () => {
      const cancelled = airborne([
        ...Array.from({ length: 30 }, () => 1.5),
        ...Array.from({ length: 30 }, () => -5)
      ])
      const fromCruise = run(CRUISE, cancelled)
      expect(phasesOf(fromCruise)).toEqual(['cruise', 'climb', 'descent'])
      expect(fromCruise.at(-2)?.phase).toBe('climb')
      const afterTakeoff = run({ ...INITIAL_PHASE_STATE, phase: 'climb' }, cancelled)
      expect(afterTakeoff.every((r) => r.phase === 'climb')).toBe(true)
      expect(afterTakeoff.at(-1)?.climbFromCruise).toBe(false)
    })

    it('needs thirty samples in a row over 200 fpm: twenty-nine, a dip, and twenty-nine again stay cruise', () => {
      const climbing = Array.from({ length: 29 }, () => 1.5)
      expect(run(CRUISE, airborne([...climbing, 0.9, ...climbing])).every((r) => r.phase === 'cruise')).toBe(
        true
      )
      expect(run(CRUISE, airborne([...climbing, 1.5])).at(-1)?.phase).toBe('climb')
    })
  })

  describe('tracking that starts in the air', () => {
    const air = (verticalSpeedMs: number, altitudeAglM = 3000): Partial<SimTelemetry> => ({
      onGround: false,
      altitudeAglM,
      verticalSpeedMs,
      groundSpeedMs: 200
    })
    const ticks = (count: number, overrides: Partial<SimTelemetry>): Partial<SimTelemetry>[] =>
      Array.from({ length: count }, () => overrides)

    it('picks the phase the flight is in after ten airborne samples: climb, cruise or descent', () => {
      expect(run(INITIAL_PHASE_STATE, ticks(10, air(8))).at(-1)?.phase).toBe('climb')
      expect(run(INITIAL_PHASE_STATE, ticks(10, air(0.1))).at(-1)?.phase).toBe('cruise')
      expect(run(INITIAL_PHASE_STATE, ticks(10, air(-6))).at(-1)?.phase).toBe('descent')
    })

    it('waits for ten samples, and for the aircraft to be well off the ground', () => {
      expect(run(INITIAL_PHASE_STATE, ticks(9, air(8))).at(-1)?.phase).toBe('preflight')
      expect(run(INITIAL_PHASE_STATE, ticks(30, air(0, 5))).at(-1)?.phase).toBe('preflight')
    })

    it('starts the count again after a tick on the ground', () => {
      const flickering = [...ticks(9, air(8)), { onGround: true }, ...ticks(9, air(8))]
      expect(run(INITIAL_PHASE_STATE, flickering).at(-1)?.phase).toBe('preflight')
    })

    it('carries on normally from there: a descent that lands reaches landing', () => {
      const flight = [...ticks(10, air(-6)), { onGround: true, groundSpeedMs: 65 }]
      expect(run(INITIAL_PHASE_STATE, flight).at(-1)?.phase).toBe('landing')
    })
  })

  it('lands on the first tick on the ground in descent, and notes the flight has landed', () => {
    const [landed] = run({ ...INITIAL_PHASE_STATE, phase: 'descent' }, [
      { onGround: true, groundSpeedMs: 70 }
    ])
    expect(landed).toMatchObject({ phase: 'landing', hasLanded: true })
  })

  it('goes back to climb after three airborne ticks on the rollout, not one', () => {
    const rollout: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'landing', hasLanded: true }
    const air = { onGround: false, groundSpeedMs: 60 }
    const [one, two, three] = run(rollout, [air, air, air])
    expect([one?.phase, two?.phase, three?.phase]).toEqual(['landing', 'landing', 'climb'])
    const [bounce, down] = run(rollout, [air, { onGround: true, groundSpeedMs: 40 }])
    expect([bounce?.phase, down?.phase]).toEqual(['landing', 'landing'])
  })

  describe('shutdown', () => {
    const landedTaxi: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'taxi', hasLanded: true }
    const parked: Partial<SimTelemetry> = { groundSpeedMs: 0, parkingBrakeOn: true, engineCombustion1: false }

    it('shuts down when parked after landing, and only with auto-shutdown on', () => {
      expect(run(landedTaxi, [parked])[0]?.phase).toBe('shutdown')
      expect(run(landedTaxi, [parked], { ...SETTINGS, autoShutdown: false })[0]?.phase).toBe('taxi')
      expect(run({ ...INITIAL_PHASE_STATE }, [parked])[0]?.phase).toBe('preflight')
    })

    // Flights 253 and 259 (Fenix A320): the sim read the brake as off from the gate onwards, and neither finished.
    it('shuts down without the parking brake, which an aircraft can stop passing to the sim', () => {
      expect(run(landedTaxi, [{ ...parked, parkingBrakeOn: false }])[0]?.phase).toBe('shutdown')
    })

    it('waits for every engine: taxiing in on engine 2 is not a shutdown, even stopped with the brake set', () => {
      const holding = { ...parked, engineCombustion2: true }
      expect(run(landedTaxi, [holding])[0]?.phase).toBe('taxi')
      expect(
        run(landedTaxi, [holding, { ...holding, engineCombustion2: false }]).map((r) => r.phase)
      ).toEqual(['taxi', 'shutdown'])
    })

    it('waits for engines 3 and 4 on a four-engine aircraft', () => {
      expect(run(landedTaxi, [{ ...parked, engineCombustion3: true }])[0]?.phase).toBe('taxi')
      expect(run(landedTaxi, [{ ...parked, engineCombustion4: true }])[0]?.phase).toBe('taxi')
      const allOff = {
        ...parked,
        engineCombustion2: false,
        engineCombustion3: false,
        engineCombustion4: false
      }
      expect(run(landedTaxi, [allOff])[0]?.phase).toBe('shutdown')
    })

    // The window that shows the flight learns it has ended from this point, so it can't wait for the recording interval: telemetry
    // arrives about once a second, a few milliseconds early as often as late.
    it('records the shutdown tick even when it comes under a second after the last point', () => {
      const step = stepPhase({ ...landedTaxi, lastPointAtMs: T0 }, telemetry(parked), T0 + 990, SETTINGS)
      expect(step.state.phase).toBe('shutdown')
      expect(step.record).toBe(true)
    })

    it('does not shut down while still rolling with the engines off', () => {
      expect(run(landedTaxi, [{ ...parked, groundSpeedMs: 1 }])[0]?.phase).toBe('taxi')
    })

    it('never shuts down before a landing: a stop with the engines off on the way out is not the end of the flight', () => {
      const taxiOut: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'taxi' }
      expect(run(taxiOut, [parked])[0]?.phase).toBe('taxi')
    })
  })

  it('freezes while paused or slewing: no change, no point', () => {
    const state: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'taxi' }
    const paused = stepPhase(state, telemetry({ groundSpeedMs: 25 }), T0, { ...SETTINGS, paused: true })
    expect(paused).toEqual({ state, record: false })
    const slewing = stepPhase(state, telemetry({ groundSpeedMs: 25, slewActive: true }), T0, SETTINGS)
    expect(slewing).toEqual({ state, record: false })
  })

  it('records the first tick, then one per second on the ground, two in climb, five in cruise', () => {
    const records = (phase: PhaseState['phase'], gapS: number): boolean[] => {
      let state: PhaseState = { ...INITIAL_PHASE_STATE, phase }
      const out: boolean[] = []
      for (const at of [0, gapS, gapS * 2]) {
        const step = stepPhase(
          state,
          telemetry({
            onGround: phase === 'taxi',
            groundSpeedMs: 5,
            verticalSpeedMs: phase === 'climb' ? 5 : 0
          }),
          T0 + at * 1000,
          SETTINGS
        )
        state = step.state
        out.push(step.record)
      }
      return out
    }
    expect(records('taxi', 1)).toEqual([true, true, true])
    expect(records('climb', 1)).toEqual([true, false, true])
    expect(records('cruise', 2)).toEqual([true, false, false])
    expect(records('cruise', 5)).toEqual([true, true, true])
  })

  it('does not change the state it was given', () => {
    const before = structuredClone(INITIAL_PHASE_STATE)
    stepPhase(INITIAL_PHASE_STATE, telemetry({ groundSpeedMs: 3, engineCombustion1: true }), T0, SETTINGS)
    expect(INITIAL_PHASE_STATE).toEqual(before)
  })
})

describe('buildTrackPoint', () => {
  it('stamps the flight, the phase after the tick, the resume segment and the time', () => {
    const state: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'cruise', resumeSegment: 2 }
    const point = buildTrackPoint(42, state, telemetry({ latitude: 40, fuelTotalKg: 4321 }), new Date(T0))
    expect(point).toMatchObject({
      flightId: 42,
      phase: 'cruise',
      resumeSegment: 2,
      latitude: 40,
      fuelKg: 4321,
      tsUtc: '2026-10-01T12:00:00.000Z',
      excludedReason: null
    })
  })
})
