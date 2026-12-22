import { describe, expect, it } from 'vitest'
import type { FlightPhase, SimTelemetry } from '@shared/ipc'
import { METRES_PER_NM } from '@shared/geo'
import type { ApproachFix, GoAround, NearestAirport } from './approach-step'
import { INITIAL_PHASE_STATE, stepPhase, type PhaseSettings, type PhaseState } from './flight-phase-step'

const T0 = Date.UTC(2026, 10, 21, 12, 0, 0)

/** An airborne sample, descending gently, gear down, with the values the approach rules read. */
function sample(over: Partial<SimTelemetry> = {}): SimTelemetry {
  return {
    latitude: 22.3,
    longitude: 113.9,
    altitudeM: 1500,
    altitudeAglM: 1490,
    verticalSpeedMs: -3,
    groundSpeedMs: 100,
    onGround: false,
    gearHandlePosition: 1,
    engineCombustion1: true,
    slewActive: false,
    ...over
  } as SimTelemetry
}

/** The nearest airport `nm` nautical miles away (ZJSY), or none. */
const near = (nm: number | null) => (): NearestAirport | null =>
  nm === null ? null : { icao: 'ZJSY', distanceM: nm * METRES_PER_NM }

/** Everything the run saw. */
interface Run {
  state: PhaseState
  /** The phase after each tick. */
  phases: FlightPhase[]
  goArounds: { atTick: number; goAround: GoAround }[]
}

/**
 * Runs ticks one second apart from a state.
 *
 * @param from Where it starts.
 * @param ticks The samples.
 * @param over The settings to change.
 * @returns The state, the phase after each tick, and each go-around logged with its tick.
 */
function run(from: PhaseState, ticks: SimTelemetry[], over: Partial<PhaseSettings> = {}): Run {
  const settings: PhaseSettings = {
    paused: false,
    autoShutdown: true,
    runwayCheck: () => null,
    nearestAirport: near(null),
    boxEpisodeAtMs: null,
    approachFixes: () => null,
    ...over
  }
  let state = from
  const phases: FlightPhase[] = []
  const goArounds: Run['goArounds'] = []
  ticks.forEach((t, i) => {
    const step = stepPhase(state, t, T0 + i * 1000, settings)
    state = step.state
    phases.push(state.phase)
    if (step.goAround) goArounds.push({ atTick: i, goAround: step.goAround })
  })
  return { state, phases, goArounds }
}

/**
 * @param count How many samples.
 * @param over What each sample changes.
 * @returns That many identical samples.
 */
function repeat(count: number, over: Partial<SimTelemetry> = {}): SimTelemetry[] {
  return Array.from({ length: count }, () => sample(over))
}

const IN_CRUISE: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'cruise' }
/** High and level, far up: the highest point the drop is measured from. */
const HIGH = { altitudeM: 3000, altitudeAglM: 2990, verticalSpeedMs: 0 }
/** Level at 6,860 ft above the ground: below the 8,000 ft the Cleared Approach box needs, above the 4,000 ft of near-and-low. */
const BOX_LEVEL = { altitudeM: 2100, altitudeAglM: 2090, verticalSpeedMs: 0 }
/** Low and level, near the field: below 4,000 ft AGL (1,219 m) and well below the high point. */
const LOW = { altitudeM: 900, altitudeAglM: 890, verticalSpeedMs: -1 }

describe('Approach starts on any one of three signals', () => {
  it('near an airport and low: within 15 nm, below 4,000 ft AGL, not climbing for 10 s, and 150 m below the highest point', () => {
    const r = run(IN_CRUISE, [...repeat(12, HIGH), ...repeat(12, LOW)], { nearestAirport: near(10) })
    // The first low sample has had 10+ airborne samples of not climbing: approach on it.
    expect(r.phases.indexOf('approach')).toBe(12)
  })

  it('does not start from 16 nm, from above 4,000 ft AGL, or without the descent from the highest point', () => {
    expect(
      run(IN_CRUISE, [...repeat(12, HIGH), ...repeat(12, LOW)], { nearestAirport: near(16) }).phases
    ).not.toContain('approach')
    const high = { altitudeM: 2000, altitudeAglM: 1500, verticalSpeedMs: 0 }
    expect(run(IN_CRUISE, repeat(30, high), { nearestAirport: near(5) }).phases).not.toContain('approach')
    // Low from the start with no height to come down from: the climb-out of the departure airport is not an approach.
    expect(
      run(IN_CRUISE, repeat(30, { ...LOW, verticalSpeedMs: 0 }), { nearestAirport: near(5) }).phases
    ).not.toContain('approach')
  })

  it('does not start while climbing, and needs 10 samples of not climbing', () => {
    const climbing = repeat(12, { ...LOW, verticalSpeedMs: 5 })
    const r = run(IN_CRUISE, [...repeat(12, HIGH), ...climbing], { nearestAirport: near(5) })
    expect(r.phases).not.toContain('approach')
    // Nine not-climbing samples are not enough; the tenth is.
    const nine = run(
      IN_CRUISE,
      [...repeat(12, HIGH), ...repeat(1, { ...LOW, verticalSpeedMs: 5 }), ...repeat(9, LOW)],
      {
        nearestAirport: near(5)
      }
    )
    expect(nine.phases).not.toContain('approach')
    const ten = run(
      IN_CRUISE,
      [...repeat(12, HIGH), ...repeat(1, { ...LOW, verticalSpeedMs: 5 }), ...repeat(10, LOW)],
      {
        nearestAirport: near(5)
      }
    )
    expect(ten.phases.at(-1)).toBe('approach')
  })

  it('gear down: the lever seen up for 10 airborne seconds, then down, not climbing, inside 15 nm or with no airport known', () => {
    const up = repeat(12, { ...HIGH, gearHandlePosition: 0 })
    const down = repeat(12, { ...HIGH, gearHandlePosition: 1 })
    // No airport known (far from any): counts.
    expect(run(IN_CRUISE, [...up, ...down]).phases.at(-1)).toBe('approach')
    // 22 nm out, level, gear down (flight 238): not an approach.
    expect(run(IN_CRUISE, [...up, ...down], { nearestAirport: near(22) }).phases).not.toContain('approach')
    // 14 nm out: yes.
    expect(run(IN_CRUISE, [...up, ...down], { nearestAirport: near(14) }).phases.at(-1)).toBe('approach')
  })

  it('a fixed-gear aircraft (lever always down) never gets Approach from the gear alone', () => {
    expect(run(IN_CRUISE, repeat(60, HIGH), { nearestAirport: near(5) }).phases).not.toContain('approach')
  })

  it('a lever seen up for fewer than 10 seconds does not arm the gear signal', () => {
    const r = run(IN_CRUISE, [...repeat(9, { ...HIGH, gearHandlePosition: 0 }), ...repeat(15, HIGH)])
    expect(r.phases).not.toContain('approach')
  })

  it('the gear memory starts again at a real touchdown', () => {
    const up = repeat(12, { ...HIGH, gearHandlePosition: 0 })
    const ground = repeat(5, {
      onGround: true,
      altitudeAglM: 0,
      altitudeM: 10,
      verticalSpeedMs: 0,
      groundSpeedMs: 0
    })
    // Up in the air, touch down (3+ airborne samples 10+ m up before), then airborne gear-down without raising it again: no approach.
    const r = run(IN_CRUISE, [...up, ...ground, ...repeat(15, HIGH)])
    expect(r.phases.slice(up.length + ground.length)).not.toContain('approach')
  })

  it('a Cleared Approach episode arms the signal; it counts only inside 15 nm and when not climbing', () => {
    const episode = T0 + 1000
    // 36 nm out: nothing, however long.
    expect(
      run(IN_CRUISE, repeat(40, BOX_LEVEL), { nearestAirport: near(36), boxEpisodeAtMs: episode }).phases
    ).not.toContain('approach')
    // Inside 15 nm: approach at once (10 s not climbing already counted).
    const r = run(IN_CRUISE, repeat(40, BOX_LEVEL), { nearestAirport: near(14), boxEpisodeAtMs: episode })
    expect(r.phases.indexOf('approach')).toBe(9)
  })

  it('the box counts only below 8,000 ft above the ground: flight 258 was cleared at 11,180 ft, 10 nm from a small field beneath its route (Callum, 2026-12-01)', () => {
    const above = { altitudeM: 3500, altitudeAglM: 3400, verticalSpeedMs: 0 } // 11,155 ft
    expect(
      run(IN_CRUISE, repeat(60, above), { nearestAirport: near(10), boxEpisodeAtMs: T0 }).phases
    ).not.toContain('approach')
    // The episode stays armed: on the first sample below 8,000 ft (2,438 m), with 10 s of not climbing behind it, it counts.
    const down = [
      ...repeat(30, above),
      ...repeat(30, { altitudeM: 2400, altitudeAglM: 2390, verticalSpeedMs: -1 })
    ]
    const r = run(IN_CRUISE, down, { nearestAirport: near(10), boxEpisodeAtMs: T0 })
    expect(r.phases.indexOf('approach')).toBe(30)
    // ...and the episode is used up then, so a go-around cannot bring it back.
    expect(r.state.approach.boxUsedMs).toBe(T0)
    // Just above the line does not count, just below does (the line is 2,438.4 m).
    const edge = (agl: number) =>
      run(IN_CRUISE, repeat(20, { altitudeM: agl + 10, altitudeAglM: agl, verticalSpeedMs: 0 }), {
        nearestAirport: near(10),
        boxEpisodeAtMs: T0
      }).phases
    expect(edge(2439)).not.toContain('approach')
    expect(edge(2438)).toContain('approach')
  })

  it('does not change the other two signals above 8,000 ft: the gear down, and near-and-low, start it as before', () => {
    const up = repeat(12, { ...HIGH, gearHandlePosition: 0 })
    const down = repeat(12, { ...HIGH, gearHandlePosition: 1 })
    expect(run(IN_CRUISE, [...up, ...down], { nearestAirport: near(10) }).phases.at(-1)).toBe('approach')
  })

  it('an unknown distance lets the box count, and not the airport signal', () => {
    const r = run(IN_CRUISE, repeat(20, BOX_LEVEL), { nearestAirport: near(null), boxEpisodeAtMs: T0 })
    expect(r.phases.at(-1)).toBe('approach')
    const lowOnly = run(IN_CRUISE, [...repeat(12, BOX_LEVEL), ...repeat(12, LOW)], {
      nearestAirport: near(null)
    })
    expect(lowOnly.phases).not.toContain('approach')
  })

  it('the earliest signal starts it, and the others change nothing after', () => {
    // The box is within range from the start; the near-and-low would come 12 samples later.
    const r = run(IN_CRUISE, [...repeat(12, BOX_LEVEL), ...repeat(12, LOW)], {
      nearestAirport: near(10),
      boxEpisodeAtMs: T0
    })
    expect(r.phases.indexOf('approach')).toBe(9)
    expect(r.phases.slice(9).every((p) => p === 'approach')).toBe(true)
  })

  it('starts from climb and descent too, never from the ground phases', () => {
    const fromDescent = run({ ...INITIAL_PHASE_STATE, phase: 'descent' }, repeat(15, BOX_LEVEL), {
      nearestAirport: near(5),
      boxEpisodeAtMs: T0
    })
    expect(fromDescent.phases.at(-1)).toBe('approach')
    const fromClimb = run({ ...INITIAL_PHASE_STATE, phase: 'climb' }, repeat(15, BOX_LEVEL), {
      nearestAirport: near(5),
      boxEpisodeAtMs: T0
    })
    expect(fromClimb.phases.at(-1)).toBe('approach')
    const onGround = run(
      { ...INITIAL_PHASE_STATE, phase: 'taxi' },
      repeat(15, { onGround: true, altitudeAglM: 0, verticalSpeedMs: 0, groundSpeedMs: 3 }),
      { nearestAirport: near(1), boxEpisodeAtMs: T0 }
    )
    expect(onGround.phases).not.toContain('approach')
  })
})

describe('Staying in Approach, touching down, going around', () => {
  const STARTED = (over: Partial<SimTelemetry> = {}): SimTelemetry[] => [
    ...repeat(12, HIGH),
    ...repeat(12, { ...LOW, ...over })
  ]

  it('level flight stays Approach: there is no way back to cruise', () => {
    const r = run(IN_CRUISE, [...STARTED(), ...repeat(120, { ...LOW, verticalSpeedMs: 0 })], {
      nearestAirport: near(10)
    })
    expect(r.phases.at(-1)).toBe('approach')
    expect(r.phases).not.toContain('descent')
  })

  it('touchdown is landing, and sets hasLanded', () => {
    const r = run(
      IN_CRUISE,
      [...STARTED(), sample({ onGround: true, altitudeAglM: 0, altitudeM: 10, verticalSpeedMs: 0 })],
      { nearestAirport: near(2) }
    )
    expect(r.phases.at(-1)).toBe('landing')
    expect(r.state.hasLanded).toBe(true)
  })

  it('a 500 fpm climb for 10 s goes back to Climb and logs a go-around at the lowest point, with the airport', () => {
    const low = repeat(3, { ...LOW, altitudeAglM: 80, altitudeM: 90, verticalSpeedMs: -2 })
    const climb = repeat(10, { altitudeAglM: 200, altitudeM: 210, verticalSpeedMs: 3 })
    const r = run(IN_CRUISE, [...STARTED(), ...low, ...climb], { nearestAirport: near(2) })
    expect(r.phases.at(-1)).toBe('climb')
    expect(r.goArounds).toHaveLength(1)
    // Logged on the tenth climbing sample; stamped with the lowest point's time (the first of the three low samples).
    expect(r.goArounds[0].atTick).toBe(STARTED().length + low.length + 9)
    expect(r.goArounds[0].goAround).toEqual({
      atMs: T0 + STARTED().length * 1000,
      kind: 'approach',
      icao: 'ZJSY'
    })
  })

  it.each([
    ['3 nm from a runway end', 3, 1],
    ['3.1 nm from a runway end', 3.1, 0],
    ['out of reach of any runway', null, 0]
  ])('logs a go-around only near a runway: low point %s', (_, nm, logged) => {
    // Low flying well short of a field (Callum, 2026-12-22): Approach still starts within 15 nm, but nothing is written down.
    const low = repeat(3, { ...LOW, altitudeAglM: 80, altitudeM: 90, verticalSpeedMs: -2 })
    const climb = repeat(10, { altitudeAglM: 200, altitudeM: 210, verticalSpeedMs: 3 })
    const r = run(IN_CRUISE, [...STARTED(), ...low, ...climb], { nearestAirport: near(nm) })
    expect(r.goArounds).toHaveLength(logged)
  })

  it('logs a go-around at the field although the aircraft was lower above the ground farther out', () => {
    // A ridge 6 nm out at 120 m AGL, then the field at 150 m AGL: the ridge must not stand for the approach's low point.
    const at = (nm: number) => ({ icao: 'ZJSY', distanceM: nm * METRES_PER_NM })
    const ridge = repeat(3, { ...LOW, altitudeAglM: 120, altitudeM: 400, verticalSpeedMs: -2, latitude: 1 })
    const field = repeat(3, { ...LOW, altitudeAglM: 150, altitudeM: 160, verticalSpeedMs: -2 })
    const climb = repeat(10, { altitudeAglM: 300, altitudeM: 320, verticalSpeedMs: 5 })
    const r = run(IN_CRUISE, [...STARTED(), ...ridge, ...field, ...climb], {
      nearestAirport: (lat) => at(lat === 1 ? 6 : 0.4)
    })
    expect(r.goArounds).toHaveLength(1)
    expect(r.goArounds[0].goAround.atMs).toBe(T0 + (STARTED().length + ridge.length) * 1000)
  })

  it('nine climbing samples are not a go-around', () => {
    const low = repeat(3, { ...LOW, altitudeAglM: 80, altitudeM: 90 })
    const r = run(
      IN_CRUISE,
      [...STARTED(), ...low, ...repeat(9, { verticalSpeedMs: 3, altitudeAglM: 200 })],
      { nearestAirport: near(2) }
    )
    expect(r.phases.at(-1)).toBe('approach')
    expect(r.goArounds).toEqual([])
  })

  it('a climb from a lowest point above 2,000 ft AGL goes to Climb and is not logged', () => {
    // A step-down: the lowest point of the approach is 3,000 ft up (914 m), then a climb to a new altitude.
    const r = run(
      IN_CRUISE,
      [
        ...STARTED({ altitudeAglM: 900, altitudeM: 910 }),
        ...repeat(10, { verticalSpeedMs: 3, altitudeAglM: 1000 })
      ],
      {
        nearestAirport: near(10)
      }
    )
    expect(r.phases.at(-1)).toBe('climb')
    expect(r.goArounds).toEqual([])
  })

  it('a go-around flown gear down does not bring Approach back through the gear', () => {
    const low = repeat(3, { ...LOW, altitudeAglM: 80, altitudeM: 90 })
    const climb = repeat(10, { altitudeAglM: 200, altitudeM: 210, verticalSpeedMs: 3 })
    // Gear stays down through the go-around and the level-off after it: the lever was not seen up again.
    const after = repeat(40, { altitudeAglM: 600, altitudeM: 610, verticalSpeedMs: 0 })
    const r = run(IN_CRUISE, [...STARTED(), ...low, ...climb, ...after], { nearestAirport: near(3) })
    expect(r.phases.slice(STARTED().length + low.length + climb.length)).not.toContain('approach')
  })

  it('a Cleared Approach episode that arrives during Approach does not bring it back after a go-around', () => {
    const low = repeat(3, { ...LOW, altitudeAglM: 80, altitudeM: 90 })
    const climb = repeat(10, { altitudeAglM: 200, altitudeM: 210, verticalSpeedMs: 3 })
    const after = repeat(40, { altitudeAglM: 600, altitudeM: 610, verticalSpeedMs: 0 })
    // The episode starts during the approach (tick 20, within STARTED's 24): used up at once.
    const r = run(IN_CRUISE, [...STARTED(), ...low, ...climb, ...after], {
      nearestAirport: near(3),
      boxEpisodeAtMs: T0 + 20_000
    })
    expect(r.phases.slice(STARTED().length + low.length + climb.length)).not.toContain('approach')
  })

  it('a new episode after the go-around brings Approach back once back inside 15 nm and not climbing', () => {
    const low = repeat(3, { ...LOW, altitudeAglM: 80, altitudeM: 90 })
    const climb = repeat(10, { altitudeAglM: 200, altitudeM: 210, verticalSpeedMs: 3 })
    const after = repeat(20, { altitudeAglM: 600, altitudeM: 610, verticalSpeedMs: 0 })
    const ticks = [...STARTED(), ...low, ...climb, ...after]
    const settings = { nearestAirport: near(3) }
    const first = run(IN_CRUISE, ticks.slice(0, STARTED().length + low.length + climb.length), settings)
    expect(first.phases.at(-1)).toBe('climb')
    // Continue with the episode now in view (it started after the go-around).
    let state = first.state
    const phases: FlightPhase[] = []
    after.forEach((t, i) => {
      state = stepPhase(state, t, T0 + (500 + i) * 1000, {
        paused: false,
        autoShutdown: true,
        runwayCheck: () => null,
        nearestAirport: near(3),
        boxEpisodeAtMs: T0 + 400_000,
        approachFixes: () => null
      }).state
      phases.push(state.phase)
    })
    expect(phases.at(-1)).toBe('approach')
  })

  it('records every second in Approach', () => {
    const r = run(IN_CRUISE, [...STARTED(), ...repeat(3, { ...LOW, verticalSpeedMs: 0 })], {
      nearestAirport: near(10)
    })
    expect(r.state.phase).toBe('approach')
    // The state's last point time follows each second (interval 1 s): the run recorded the last tick.
    expect(r.state.lastPointAtMs).toBe(T0 + (STARTED().length + 2) * 1000)
  })

  it('resumed into Approach, a go-around is still seen: the lowest point starts at the first sample', () => {
    const resumed: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'approach' }
    const r = run(
      resumed,
      [
        ...repeat(3, { ...LOW, altitudeAglM: 150, altitudeM: 160 }),
        ...repeat(10, { altitudeAglM: 300, altitudeM: 310, verticalSpeedMs: 3 })
      ],
      { nearestAirport: near(2) }
    )
    expect(r.phases.at(-1)).toBe('climb')
    expect(r.goArounds).toHaveLength(1)
  })

  it('the pause and a slew change nothing', () => {
    const paused = run(IN_CRUISE, repeat(30, BOX_LEVEL), {
      nearestAirport: near(5),
      boxEpisodeAtMs: T0,
      paused: true
    })
    expect(paused.state.phase).toBe('cruise')
    // The same ticks, not paused, do start it: the pause is what held it.
    expect(
      run(IN_CRUISE, repeat(30, BOX_LEVEL), { nearestAirport: near(5), boxEpisodeAtMs: T0 }).state.phase
    ).toBe('approach')
    const slewing = run(IN_CRUISE, repeat(30, { ...BOX_LEVEL, slewActive: true }), {
      nearestAirport: near(5),
      boxEpisodeAtMs: T0
    })
    expect(slewing.state.phase).toBe('cruise')
  })
})

describe('Starting in the air, bounces and loading positions', () => {
  it('a flight begun in the air, low, within 15 nm and descending, starts in Approach (ten samples later, as for any flight picked up airborne)', () => {
    const low = { altitudeM: 600, altitudeAglM: 590, verticalSpeedMs: -3 }
    const r = run(INITIAL_PHASE_STATE, repeat(12, low), { nearestAirport: near(8) })
    expect(r.phases.indexOf('approach')).toBe(9)
    // Not within 15 nm, or too high, or not coming down: the ordinary seed.
    expect(run(INITIAL_PHASE_STATE, repeat(12, low), { nearestAirport: near(20) }).phases.at(-1)).toBe(
      'descent'
    )
    expect(
      run(INITIAL_PHASE_STATE, repeat(12, { ...low, altitudeAglM: 2000 }), {
        nearestAirport: near(8)
      }).phases.at(-1)
    ).toBe('descent')
    expect(
      run(INITIAL_PHASE_STATE, repeat(12, { ...low, verticalSpeedMs: 0 }), {
        nearestAirport: near(8)
      }).phases.at(-1)
    ).toBe('cruise')
  })

  it('a one-second bounce after a touchdown does not start Approach', () => {
    const ground = { onGround: true, altitudeAglM: 0, altitudeM: 10, verticalSpeedMs: 0, groundSpeedMs: 50 }
    const r = run(
      { ...INITIAL_PHASE_STATE, phase: 'landing', hasLanded: true },
      [
        ...repeat(3, ground),
        sample({ ...ground, onGround: false, altitudeAglM: 2, verticalSpeedMs: 1.5 }),
        ...repeat(3, ground)
      ],
      { nearestAirport: near(0.5), boxEpisodeAtMs: T0 }
    )
    expect(r.phases).not.toContain('approach')
    expect(r.phases).not.toContain('climb')
    expect(r.goArounds).toEqual([])
  })

  it('a loading position (no airport known) lets the gear count and not the airport rule, and nothing throws', () => {
    // The sim reports (0, 90) for a few seconds around loading: no runway there, so the distance is unknown.
    const loading = { latitude: 0, longitude: 90 }
    const up = repeat(12, { ...HIGH, ...loading, gearHandlePosition: 0 })
    const down = repeat(12, { ...HIGH, ...loading, gearHandlePosition: 1 })
    expect(run(IN_CRUISE, [...up, ...down]).phases.at(-1)).toBe('approach')
    expect(
      run(IN_CRUISE, [...repeat(12, { ...HIGH, ...loading }), ...repeat(12, { ...LOW, ...loading })]).phases
    ).not.toContain('approach')
  })
})

describe('A go-around after a touchdown', () => {
  const LANDING: PhaseState = { ...INITIAL_PHASE_STATE, phase: 'landing', hasLanded: true }
  const rollout = (n: number): SimTelemetry[] =>
    repeat(n, { onGround: true, altitudeAglM: 0, altitudeM: 10, verticalSpeedMs: 0, groundSpeedMs: 60 })
  const airborne = (n: number): SimTelemetry[] =>
    repeat(n, { altitudeAglM: 40, altitudeM: 50, verticalSpeedMs: 4, groundSpeedMs: 70 })

  it('a touch-and-go is logged once it has stayed airborne 12 s, stamped with the lift-off and the airport', () => {
    const r = run(LANDING, [...rollout(3), ...airborne(15)], { nearestAirport: near(0.5) })
    expect(r.state.phase).toBe('climb')
    expect(r.goArounds).toHaveLength(1)
    expect(r.goArounds[0].goAround).toEqual({ atMs: T0 + 3000, kind: 'afterTouchdown', icao: 'ZJSY' })
    // Three airborne samples to leave 'landing' (the third counts as the first of ten confirming ones): the twelfth airborne sample.
    expect(r.goArounds[0].atTick).toBe(3 + 12 - 1)
  })

  it.each([1, 2])(
    'a touch of %i s forgets the height flown before it, so climbing away is not an approach and a second go-around',
    (touch) => {
      const high: PhaseState = {
        ...LANDING,
        approach: { ...LANDING.approach, highAltM: 3000, airRun: 30, airMaxAglM: 900 }
      }
      const climbOut = repeat(20, {
        altitudeAglM: 120,
        altitudeM: 130,
        verticalSpeedMs: 4,
        groundSpeedMs: 70
      })
      const level = repeat(20, { altitudeAglM: 120, altitudeM: 130, verticalSpeedMs: 0, groundSpeedMs: 70 })
      const r = run(high, [...rollout(touch), ...climbOut, ...level, ...climbOut], {
        nearestAirport: near(0.5)
      })
      expect(r.goArounds.map((g) => g.goAround.kind)).toEqual(['afterTouchdown'])
      expect(r.phases).not.toContain('approach')
    }
  )

  it('a bounce that comes back down is not a go-around', () => {
    // Four airborne samples (it goes to climb), then back on the ground: backOnGround returns it to landing.
    const r = run(LANDING, [...rollout(3), ...airborne(4), ...rollout(6)], { nearestAirport: near(0.5) })
    expect(r.goArounds).toEqual([])
    expect(r.state.phase).not.toBe('climb')
  })

  it('a stop-and-go from taxi is a new departure, not a go-around', () => {
    const r = run(
      { ...INITIAL_PHASE_STATE, phase: 'taxi', hasLanded: true },
      [...rollout(2), ...airborne(20)],
      {
        nearestAirport: near(0.5)
      }
    )
    expect(r.state.phase).toBe('climb')
    expect(r.goArounds).toEqual([])
  })

  it('nothing is logged when no landing came first', () => {
    const r = run({ ...INITIAL_PHASE_STATE, phase: 'landing', hasLanded: false }, [
      ...rollout(3),
      ...airborne(20)
    ])
    expect(r.goArounds).toEqual([])
  })

  it('a missing airport is logged as null', () => {
    const r = run(LANDING, [...rollout(3), ...airborne(15)])
    expect(r.goArounds[0].goAround.icao).toBeNull()
  })
})

describe("Approach starts on passing the selected approach's first fix (Callum, 2026-12-01)", () => {
  /** A made-up approach: the IAF, a fix 30 nm on, and the final approach fix. */
  const FIXES: ApproachFix[] = [
    { ident: 'IAF', lat: 51, lon: 0 },
    { ident: 'MID', lat: 51, lon: -0.8 },
    { ident: 'FAF', lat: 51, lon: -1.2 }
  ]
  /** 60 nm north of the IAF: far from every fix. */
  const FAR = { latitude: 52, longitude: 0 }
  const at = (lat: number, lon: number) => ({ latitude: lat, longitude: lon })
  /** Level at 6,860 ft above the ground, so neither near-and-low nor a climb is in play. */
  const LEVEL = { altitudeM: 2100, altitudeAglM: 2090, verticalSpeedMs: 0 }
  const withFixes = (over: Partial<PhaseSettings> = {}): Partial<PhaseSettings> => ({
    approachFixes: () => FIXES,
    ...over
  })

  it('starts when the aircraft comes within 1 nm of the IAF, and not at 1.2 nm', () => {
    const r = run(
      IN_CRUISE,
      [
        ...repeat(20, { ...LEVEL, ...FAR }),
        ...repeat(10, { ...LEVEL, ...at(51 + 1.2 / 60, 0) }),
        ...repeat(5, { ...LEVEL, ...at(51 + 0.9 / 60, 0) })
      ],
      withFixes()
    )
    expect(r.phases.indexOf('approach')).toBe(30)
  })

  it('needs 10 s of not climbing: a climb through the fix does not start it, the level-off after it does', () => {
    const r = run(
      IN_CRUISE,
      [
        ...repeat(20, { ...LEVEL, ...FAR }),
        ...repeat(8, { ...LEVEL, ...at(51, 0), verticalSpeedMs: 4 }),
        ...repeat(12, { ...LEVEL, ...at(51, 0) })
      ],
      withFixes()
    )
    expect(r.phases.indexOf('approach')).toBe(37)
  })

  it('the Cleared Approach box does not start it while the approach has fixes, and does with none selected', () => {
    const ticks = repeat(40, { ...LEVEL, ...at(52, 0) })
    const opts = { nearestAirport: near(14), boxEpisodeAtMs: T0 }
    expect(run(IN_CRUISE, ticks, withFixes(opts)).phases).not.toContain('approach')
    expect(run(IN_CRUISE, ticks, opts).phases).toContain('approach')
    // Fixes unknown (an empty list: the legs were not fetched) is today's rule.
    expect(run(IN_CRUISE, ticks, { ...opts, approachFixes: () => [] }).phases).toContain('approach')
  })

  it('a suggested approach (not chosen by the pilot) leaves the box a signal, and the first of box and fix wins (D4)', () => {
    const ticks = repeat(40, { ...LEVEL, ...at(52, 0) })
    const opts = { nearestAirport: near(14), boxEpisodeAtMs: T0 }
    expect(run(IN_CRUISE, ticks, withFixes({ ...opts, approachChosen: () => false })).phases).toContain(
      'approach'
    )
    // The same flight with the approach chosen: the box is off.
    expect(run(IN_CRUISE, ticks, withFixes({ ...opts, approachChosen: () => true })).phases).not.toContain(
      'approach'
    )
    // A suggested approach still starts on the fix when the box has not come first.
    const viaFix = run(
      IN_CRUISE,
      [...repeat(20, { ...LEVEL, ...FAR }), ...repeat(12, { ...LEVEL, ...at(51, 0) })],
      withFixes({ approachChosen: () => false })
    )
    expect(viaFix.phases.indexOf('approach')).toBe(20)
  })

  it('vectors that skip the IAF start it at the first fix actually passed', () => {
    const r = run(
      IN_CRUISE,
      [
        ...repeat(20, { ...LEVEL, ...FAR }),
        ...repeat(15, { ...LEVEL, ...at(51.3, -0.8) }),
        ...repeat(15, { ...LEVEL, ...at(51, -0.8) })
      ],
      withFixes()
    )
    // 18 nm off MID at first: not passed. On MID: the 36th tick.
    expect(r.phases.indexOf('approach')).toBe(35)
  })

  it('is armed only once the aircraft has been seen more than 3 nm from every fix', () => {
    // Starting right over the IAF (a flight picked up there): nothing until it has been away and comes back.
    expect(run(IN_CRUISE, repeat(30, { ...LEVEL, ...at(51, 0) }), withFixes()).phases).not.toContain(
      'approach'
    )
    const back = run(
      IN_CRUISE,
      [
        ...repeat(15, { ...LEVEL, ...at(51, 0) }),
        ...repeat(5, { ...LEVEL, ...at(51 + 4 / 60, 0) }),
        ...repeat(15, { ...LEVEL, ...at(51, 0) })
      ],
      withFixes()
    )
    expect(back.phases.indexOf('approach')).toBe(20)
  })

  it('a fix passed above 8,000 ft AGL does not start it (a hold at the top of the stack), and the next fix passed below does (D3)', () => {
    const high = { altitudeM: 3000, altitudeAglM: 2990, verticalSpeedMs: 0 } // 9,810 ft
    const low = { altitudeM: 2100, altitudeAglM: 2090, verticalSpeedMs: 0 } // 6,860 ft
    const r = run(
      IN_CRUISE,
      [
        ...repeat(20, { ...high, ...FAR }),
        ...repeat(20, { ...high, ...at(51, 0) }), // over the IAF at 9,810 ft: nothing, however long
        ...repeat(15, { ...low, ...at(51, -0.8) }) // MID at 6,860 ft
      ],
      withFixes()
    )
    expect(r.phases.indexOf('approach')).toBe(40)
    // Just above and just below the line (2,438.4 m), over the IAF.
    const edge = (agl: number) =>
      run(
        IN_CRUISE,
        [
          ...repeat(20, { ...FAR, altitudeM: agl + 10, altitudeAglM: agl, verticalSpeedMs: 0 }),
          ...repeat(12, { ...at(51, 0), altitudeM: agl + 10, altitudeAglM: agl, verticalSpeedMs: 0 })
        ],
        withFixes()
      ).phases
    expect(edge(2439)).not.toContain('approach')
    expect(edge(2438)).toContain('approach')
  })

  it('a loading position (0, 90) does not arm the rule: the aircraft holding at the IAF is not "seen away" from it', () => {
    const r = run(
      IN_CRUISE,
      [
        ...repeat(15, { ...LEVEL, ...at(51, 0) }),
        ...repeat(5, { ...LEVEL, latitude: 0, longitude: 90 }),
        ...repeat(15, { ...LEVEL, ...at(51, 0) })
      ],
      withFixes()
    )
    expect(r.phases).not.toContain('approach')
  })

  it('gear down and near-and-low stay as backstops for vectors that pass no fix of the approach', () => {
    const up = repeat(12, { ...HIGH, ...FAR, gearHandlePosition: 0 })
    const down = repeat(12, { ...HIGH, ...FAR, gearHandlePosition: 1 })
    expect(run(IN_CRUISE, [...up, ...down], withFixes()).phases.at(-1)).toBe('approach')
    const low = run(
      IN_CRUISE,
      [...repeat(12, { ...HIGH, ...FAR }), ...repeat(12, { ...LOW, ...FAR })],
      withFixes({ nearestAirport: near(10) })
    )
    expect(low.phases.indexOf('approach')).toBe(12)
  })

  it('a go-around re-arms it: not again over the final fixes, but on passing the IAF for the next approach', () => {
    const goAround = [
      ...repeat(20, { ...LEVEL, ...FAR }),
      ...repeat(12, { ...LEVEL, ...at(51, 0) }), // approach starts at the IAF
      ...repeat(3, { ...LOW, altitudeAglM: 80, altitudeM: 90, ...at(51, -1.2) }),
      ...repeat(10, { altitudeAglM: 200, altitudeM: 210, verticalSpeedMs: 3, ...at(51, -1.2) })
    ]
    const first = run(IN_CRUISE, goAround, withFixes({ nearestAirport: near(3) }))
    expect(first.phases.at(-1)).toBe('climb')
    // Level over the final fix, just after the go-around: it is not "passing the first fix".
    const stillThere = run(
      first.state,
      repeat(30, { ...LEVEL, ...at(51, -1.2) }),
      withFixes({ nearestAirport: near(3) })
    )
    expect(stillThere.phases).not.toContain('approach')
    // Away and round again, through the IAF: Approach again.
    const again = run(
      first.state,
      [...repeat(12, { ...LEVEL, ...FAR }), ...repeat(12, { ...LEVEL, ...at(51, 0) })],
      withFixes({ nearestAirport: near(null) })
    )
    expect(again.phases.at(-1)).toBe('approach')
  })
})
