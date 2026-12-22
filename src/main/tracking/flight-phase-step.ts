/**
 * The flight phase machine as a pure step function (coding-standards.md §10): `(state, telemetry, nowMs, settings) → state`.
 * `FlightRecorder` is the thin wrapper that holds the state and settings and builds the track point; the offline simulation and
 * the replay tests feed real captured flights through this same code. The clock comes in as input.
 */
import type { FlightPhase, NewTrackPoint, SimTelemetry } from '@shared/ipc'
import {
  INITIAL_APPROACH_MEMORY,
  approachContext,
  approachSignalHolds,
  beginApproach,
  notePendingAfterTouchdown,
  seedsApproach,
  settleAfterTouchdown,
  stepApproach,
  trackFixes,
  trackSignals,
  type ApproachContext,
  type ApproachFix,
  type ApproachMemory,
  type GoAround,
  type NearestAirport
} from './approach-step'

// Thresholds are first-pass estimates (PLAN.md doesn't prescribe exact values), to refine by watching real flights track through
// every phase; see docs/simconnect-notes.md for anything surprising. Exported: free-flight.ts's seedPhaseFromTelemetry reuses these
// two thresholds to seed a mid-session-started flight into the phase it would already be in, rather than inventing separate
// seeding-only numbers.
export const MOVING_MS = 0.5 // ~1 kt — any ground movement at all, used for pushback detection
const TAXI_SPEED_MS = 2.6 // ~5 kt — established taxi under own power vs. still being pushed
const ROLL_SPEED_MS = 18 // ~35 kt — takeoff-roll / landing-rollout boundary vs. taxi speed
export const LEVEL_VS_MS = 0.5 // ~100 fpm — vertical speed magnitude counted as "level"
const DESCENT_VS_MS = -1.0 // ~-200 fpm — sustained descent rate that ends cruise
const LEVEL_SUSTAIN_SAMPLES = 10 // consecutive 1 Hz samples of level flight to confirm cruise
// consecutive samples of descent to confirm leaving cruise. Long enough that an autopilot hunting around its level isn't read as a
// descent: flight 236 (A380) dipped below -200 fpm for 5 to 20 s six times in cruise, each a 17-33 s false descent.
const DESCENT_SUSTAIN_SAMPLES = 30
// A sustained climb from cruise is climb again (step climbs included), and cruise once level (flight-447-notes D1, 2026-12-04: flight
// 447 levelled 20 s at 17,000 ft, long enough for cruise, then climbed to 34,000 still shown as cruise). The mirror of the descent rule,
// measured on 20 captures with cruise (A380, A350, 777, A320): while cruising, the autopilot holding its level never stayed above
// +200 fpm longer than 11 s (flight 236: 5 s; 447: 7 s); the only longer runs that gained little (446: 44 s, +318 ft to FL410; 254:
// 31 s, +353 ft to FL330) were real climbs back to a level. The shortest real step climb held it 54 s, and 447's to 36, 38 and
// 40,000 ft held it 104 to 128 s.
const CLIMB_VS_MS = 1.0 // ~200 fpm
const CLIMB_SUSTAIN_SAMPLES = 30
// Consecutive airborne samples before a rollout or taxi counts as a go-around (and, the other way round, ground samples before
// 'climb'/'cruise' counts as a missed landing). One wasn't enough: a single airborne tick on a bouncy rollout sent the phase
// 'landing' -> 'climb' -> 'cruise' and recorded the whole taxi-in as cruise. Same count as touchdown-step.ts's
// MIN_AIRBORNE_SAMPLES_FOR_NEW_TOUCHDOWN, which already kept that bounce from being logged as a second landing.
const GO_AROUND_AIRBORNE_SAMPLES = 3
// Tracking started in the air (a flight picked up after takeoff, or after the app was closed mid-flight): this many consecutive airborne
// samples, well above the ground, and the machine starts from the phase the flight is in. Long enough that a sim spawning an aircraft a
// few metres up for a moment isn't taken for one.
const AIRBORNE_START_SAMPLES = 10
const AIRBORNE_START_AGL_M = 30 // ~100 ft
// docs/decisions.md: deviates from PLAN.md §5's "every 15s" — 5s reads better
// live without needing to keep the old marker/camera interpolation to hide the jump.
const CRUISE_TRACK_INTERVAL_S = 5
const CLIMB_TRACK_INTERVAL_S = 2 // slightly coarser than the 1s default elsewhere
// Taxi records at the same 1s as every other ground phase (no entry in shouldRecord). It was
// 3s until 2026-10: points then sat 20-60m apart, so every turn drew as a chord straight
// across the taxiway fillet. The map's own ground simplification (track-simplify.ts) keeps
// only the turns for display anyway, so the extra rows only cost storage.
// Descent from cruise altitude down to pattern altitude can be 20-40+ minutes at 1 Hz — the single biggest remaining point-count/CPU
// cost outside cruise itself, and unlike climb/cruise none of it needs to be dense: buildLandingRecord (landing-capture.ts)
// captures its metrics from the live telemetry tick at the descent->landing transition, not from track_point rows, so this has no
// effect on landing-analysis accuracy. Only applied above DESCENT_APPROACH_AGL_M, comfortably above where a stabilized approach
// begins, so the last stretch down to touchdown still records at full resolution.
const DESCENT_HIGH_ALTITUDE_INTERVAL_S = 5
const DESCENT_APPROACH_AGL_M = 500 // ~1,640 ft AGL

/** Everything the phase machine remembers between ticks. */
export interface PhaseState {
  phase: FlightPhase
  levelStreak: number
  descentStreak: number
  /** Consecutive samples climbing in cruise (CLIMB_VS_MS). */
  climbStreak: number
  /** In 'climb' entered from 'cruise' (a step climb), which a sustained descent can leave for 'descent'. False in every other phase. */
  climbFromCruise: boolean
  airborneStreak: number
  groundStreak: number
  /** When the last track point was recorded, epoch ms; null before the first. */
  lastPointAtMs: number | null
  // Set once, at touchdown, and never cleared: guards the taxi -> takeoff transition so a rollout or taxi-in speed blip (e.g.
  // reverse thrust pushing ground speed back over ROLL_SPEED_MS) isn't mistaken for a second takeoff roll. Without it the machine
  // got stuck in 'takeoff' after landing, which only exits via !onGround, so the flight never reached 'shutdown' and
  // auto-completion never fired.
  hasLanded: boolean
  // Tags every point this recorder writes: 0 for a flight never resumed, incremented by TrackingController.resume() each time the
  // app restarts mid-flight, or when a resume-cleanup pass finds a physically-impossible jump with no resume() involved
  // (winglog-backend's docs/plans/done/resume-track-cleanup.md: a payware aircraft's own save-state/reload). The phase machine never
  // touches it; the map uses it to avoid drawing a line across a spawn-point/teleport-back artefact, even before any cleanup
  // decides which points in a segment are spurious.
  resumeSegment: number
  /** What the approach rules remember (approach-step.ts). */
  approach: ApproachMemory
  /** The go-around this tick found, or null. Reset every tick: read it from the step's result, not from a stored state. */
  goAroundNow: GoAround | null
}

/** What the caller can switch, none of it changed by a tick. */
export interface PhaseSettings {
  /** "Freeze the phase machine on pause" (PLAN.md §7): no transitions and no points while true. */
  paused: boolean
  /** Settings → Tracking → "Finish flights automatically". Off, the machine never enters 'shutdown' on its own. */
  autoShutdown: boolean
  /** Whether a point is on a runway, or null when that can't be known. Only asked when ground speed passes ROLL_SPEED_MS while taxiing. */
  runwayCheck: (lat: number, lon: number) => boolean | null
  /** The nearest airport with a runway to a position (distance in metres), or null when none is known. Asked only when an approach rule needs it. */
  nearestAirport: (lat: number, lon: number) => NearestAirport | null
  /** When BeyondATC's latest "Cleared Approach" episode started (epoch ms), or null. Resetting it is the caller's job (TrackingController). */
  boxEpisodeAtMs: number | null
  /** The fixes of the flight's selected approach, or null when none is selected or its legs are not known (approach-step.ts). Called once a tick. */
  approachFixes: () => readonly ApproachFix[] | null
  /** Whether the selected approach was chosen by the pilot; a suggested one leaves the box a signal (D4). Absent means chosen. */
  approachChosen?: () => boolean
}

/** A flight at the gate, before anything has happened. */
export const INITIAL_PHASE_STATE: PhaseState = {
  phase: 'preflight',
  levelStreak: 0,
  descentStreak: 0,
  climbStreak: 0,
  climbFromCruise: false,
  airborneStreak: 0,
  groundStreak: 0,
  lastPointAtMs: null,
  hasLanded: false,
  resumeSegment: 0,
  approach: INITIAL_APPROACH_MEMORY,
  goAroundNow: null
}

/** What one tick produced. */
export interface PhaseStep {
  state: PhaseState
  /** Whether this tick becomes a persisted track point (its time is already in `state.lastPointAtMs`). */
  record: boolean
  /** A go-around found on this tick, to be saved on the flight. */
  goAround?: GoAround
}

/**
 * One tick of the phase machine: the current phase's own transition, then auto-shutdown, then whether the tick is recorded.
 *
 * @param state The state now.
 * @param t This tick's telemetry.
 * @param nowMs When it was received, epoch ms.
 * @param settings Paused, auto-shutdown and the runway check.
 * @returns The state after, and whether to record a point.
 */
export function stepPhase(
  state: PhaseState,
  t: SimTelemetry,
  nowMs: number,
  settings: PhaseSettings
): PhaseStep {
  // "Ignore samples while IS SLEW ACTIVE" (PLAN.md §7): slewing teleports the aircraft, which would otherwise read as a
  // physically impossible speed/phase jump.
  if (settings.paused || t.slewActive) return { state, record: false }
  const s: PhaseState = { ...state, approach: { ...state.approach }, goAroundNow: null } // a draft, changed in place below
  advancePhase(s, t, nowMs, settings)
  if (s.phase !== 'climb') s.climbFromCruise = false
  const goAround = s.goAroundNow ?? undefined
  if (!shouldRecord(s, t, nowMs)) return { state: s, record: false, goAround }
  s.lastPointAtMs = nowMs
  return { state: s, record: true, goAround }
}

/**
 * Builds the track point to store from one telemetry sample.
 *
 * @param flightId The flight.
 * @param state The state after the tick (its phase and resume segment are stamped on the point).
 * @param t The telemetry.
 * @param nowUtc When it was received.
 * @returns The track point for this flight.
 */
export function buildTrackPoint(
  flightId: number,
  state: PhaseState,
  t: SimTelemetry,
  nowUtc: Date
): NewTrackPoint {
  return {
    flightId,
    tsUtc: nowUtc.toISOString(),
    latitude: t.latitude,
    longitude: t.longitude,
    altitudeM: t.altitudeM,
    pressureAltitudeM: t.pressureAltitudeM,
    altitudeAglM: t.altitudeAglM,
    indicatedAirspeedMs: t.indicatedAirspeedMs,
    machSpeed: t.machSpeed,
    groundSpeedMs: t.groundSpeedMs,
    verticalSpeedMs: t.verticalSpeedMs,
    headingTrueDeg: t.headingTrueDeg,
    pitchDeg: t.pitchDeg,
    bankDeg: t.bankDeg,
    phase: state.phase,
    onGround: t.onGround,
    fuelKg: t.fuelTotalKg,
    gForce: t.gForce,
    windSpeedMs: t.windSpeedMs,
    windDirectionDeg: t.windDirectionDeg,
    resumeSegment: state.resumeSegment,
    simRate: t.simRate,
    excludedReason: null
  }
}

/**
 * The current phase's own transition, then auto-shutdown.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param nowMs When it was received, epoch ms.
 * @param settings The runway check, the approach inputs and the auto-shutdown switch.
 */
function advancePhase(s: PhaseState, t: SimTelemetry, nowMs: number, settings: PhaseSettings): void {
  trackSignals(s.approach, t, nowMs)
  const ctx = approachContext(
    settings.nearestAirport,
    t,
    settings.boxEpisodeAtMs,
    settings.approachFixes(),
    settings.approachChosen?.() ?? true
  )
  trackFixes(s.approach, t, ctx)
  switch (s.phase) {
    case 'preflight':
      fromPreflight(s, t, nowMs, ctx)
      break
    case 'pushback':
      if (t.groundSpeedMs > TAXI_SPEED_MS) s.phase = 'taxi'
      break
    case 'taxi':
      fromTaxi(s, t, settings)
      break
    case 'takeoff':
      fromTakeoff(s, t)
      break
    case 'climb':
      fromClimb(s, t, nowMs, ctx)
      break
    case 'cruise':
      fromCruise(s, t, nowMs, ctx)
      break
    case 'descent':
      fromDescent(s, t, nowMs, ctx)
      break
    case 'approach':
      fromApproach(s, t, nowMs, ctx)
      break
    case 'landing':
      fromLanding(s, t, ctx)
      break
    case 'shutdown':
      break
  }
  // A climb-out after a touchdown is confirmed (or dropped as a bounce) a few seconds later, whichever phase it has reached by then.
  s.goAroundNow ??= settleAfterTouchdown(s.approach, t)
  shutDownIfParked(s, t, settings)
}

/**
 * From 'preflight': the first ground movement is pushback; or, if tracking began in the air, the phase the flight is in.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The approach inputs.
 */
function fromPreflight(s: PhaseState, t: SimTelemetry, nowMs: number, ctx: ApproachContext): void {
  if (t.onGround) {
    s.airborneStreak = 0
    if (t.groundSpeedMs > MOVING_MS || t.engineCombustion1) s.phase = 'pushback'
    return
  }
  s.airborneStreak = t.altitudeAglM > AIRBORNE_START_AGL_M ? s.airborneStreak + 1 : 0
  if (s.airborneStreak < AIRBORNE_START_SAMPLES) return
  s.airborneStreak = 0
  if (seedsApproach(t, ctx.nearest())) {
    s.phase = 'approach'
    beginApproach(s.approach, t, nowMs, ctx)
  } else if (t.verticalSpeedMs >= LEVEL_VS_MS) s.phase = 'climb'
  else if (t.verticalSpeedMs < DESCENT_VS_MS) s.phase = 'descent'
  else s.phase = 'cruise'
}

/**
 * From 'taxi': a go-around, or the takeoff roll.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param settings The runway check.
 */
function fromTaxi(s: PhaseState, t: SimTelemetry, settings: PhaseSettings): void {
  // A stop-and-go (taxi back into the air) is a new departure, not a go-around: only 'landing' notes one (Callum, 2026-11-30).
  // A genuine go-around/touch-and-go — the aircraft is actually airborne again, not just a rollout groundspeed blip (that case never
  // leaves the ground) — goes straight back to 'climb', same as 'landing'. Checked before the hasLanded-guarded branch so a real
  // second departure is never mistaken for the rollout noise that guard exists to block.
  if (goneAround(s, t)) return
  // Only on a runway, when that's known: a fast taxi along a parallel taxiway isn't the takeoff roll.
  if (
    !s.hasLanded &&
    t.groundSpeedMs > ROLL_SPEED_MS &&
    settings.runwayCheck(t.latitude, t.longitude) !== false
  ) {
    s.phase = 'takeoff'
  }
}

/**
 * From 'landing': slowed to taxi speed, or a go-around (a rejected landing or touch-and-go that never slowed through
 * ROLL_SPEED_MS), as from 'taxi'.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param ctx The approach inputs.
 */
function fromLanding(s: PhaseState, t: SimTelemetry, ctx: ApproachContext): void {
  if (goneAround(s, t)) {
    // Only after a landing, and only once it stays airborne (settleAfterTouchdown): a bounce is not a go-around.
    if (s.phase === 'climb' && s.hasLanded) notePendingAfterTouchdown(s.approach, ctx)
    return
  }
  if (t.groundSpeedMs < ROLL_SPEED_MS) s.phase = 'taxi'
}

/**
 * From 'takeoff': airborne, or a rejected takeoff back to 'taxi'.
 *
 * @param s The draft state.
 * @param t This tick.
 */
function fromTakeoff(s: PhaseState, t: SimTelemetry): void {
  // A rejected takeoff — aborted before ever leaving the ground — has no way back to 'taxi' without the speed check: the only other
  // exit is !t.onGround, which never happens if the aircraft decelerates and taxis back instead of departing. Mirrors 'landing'.
  if (!t.onGround) {
    s.phase = 'climb'
    return
  }
  if (t.groundSpeedMs < ROLL_SPEED_MS) s.phase = 'taxi'
}

/**
 * From 'climb': level for long enough is cruise; a climb from cruise descending for long enough is descent.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The approach inputs.
 */
function fromClimb(s: PhaseState, t: SimTelemetry, nowMs: number, ctx: ApproachContext): void {
  if (backOnGround(s, t)) return
  if (startApproachIfSignalled(s, t, nowMs, ctx)) return
  s.levelStreak = Math.abs(t.verticalSpeedMs) < LEVEL_VS_MS ? s.levelStreak + 1 : 0
  if (s.levelStreak >= LEVEL_SUSTAIN_SAMPLES) {
    s.phase = 'cruise'
    s.levelStreak = 0
    return
  }
  // A step climb that turns into a descent (a cancelled step) is descent, as it would be from cruise. Not after the takeoff: an initial
  // climb keeps its own ways out (a circuit lands straight from climb).
  if (!s.climbFromCruise) return
  s.descentStreak = t.verticalSpeedMs < DESCENT_VS_MS ? s.descentStreak + 1 : 0
  if (s.descentStreak >= DESCENT_SUSTAIN_SAMPLES) {
    s.phase = 'descent'
    s.descentStreak = 0
  }
}

/**
 * From 'cruise': descending for long enough is descent; climbing for long enough is climb again (a step climb, or the rest of a climb
 * after a long level-off); an approach signal is approach.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The approach inputs.
 */
function fromCruise(s: PhaseState, t: SimTelemetry, nowMs: number, ctx: ApproachContext): void {
  if (backOnGround(s, t)) return
  if (startApproachIfSignalled(s, t, nowMs, ctx)) return
  s.descentStreak = t.verticalSpeedMs < DESCENT_VS_MS ? s.descentStreak + 1 : 0
  s.climbStreak = t.verticalSpeedMs > CLIMB_VS_MS ? s.climbStreak + 1 : 0
  if (s.descentStreak >= DESCENT_SUSTAIN_SAMPLES) {
    s.phase = 'descent'
    s.descentStreak = 0
    s.levelStreak = 0
  } else if (s.climbStreak >= CLIMB_SUSTAIN_SAMPLES) {
    // fromClimb's level rule brings it back to cruise.
    s.phase = 'climb'
    s.climbFromCruise = true
    s.climbStreak = 0
    s.levelStreak = 0
  }
}

/**
 * From 'descent': touchdown is landing; an approach signal is approach; levelling off again is back to cruise.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The approach inputs.
 */
function fromDescent(s: PhaseState, t: SimTelemetry, nowMs: number, ctx: ApproachContext): void {
  // Matches the touchdown detection: the on-ground false→true transition.
  if (t.onGround) {
    s.phase = 'landing'
    s.hasLanded = true
    return
  }
  if (startApproachIfSignalled(s, t, nowMs, ctx)) return
  // A routine flight-level step-down sustains a descent rate for well over DESCENT_SUSTAIN_SAMPLES too, so without this a level-off
  // afterwards would leave the flight stuck recording as "descent" all the way to touchdown.
  s.levelStreak = Math.abs(t.verticalSpeedMs) < LEVEL_VS_MS ? s.levelStreak + 1 : 0
  if (s.levelStreak >= LEVEL_SUSTAIN_SAMPLES) {
    s.phase = 'cruise'
    s.levelStreak = 0
  }
}

/**
 * From 'approach': touchdown is landing; a sustained climb is a go-around, back to 'climb'. Level flight stays 'approach'.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The approach inputs.
 */
function fromApproach(s: PhaseState, t: SimTelemetry, nowMs: number, ctx: ApproachContext): void {
  const step = stepApproach(s.approach, t, nowMs, ctx)
  if (step.outcome === 'touchdown') {
    s.phase = 'landing'
    s.hasLanded = true
    return
  }
  if (step.outcome === 'goAround') {
    s.phase = 'climb'
    s.levelStreak = 0
    s.descentStreak = 0
    s.climbStreak = 0
    s.goAroundNow = step.goAround
  }
}

/**
 * Starts 'approach' when one of its three signals holds (approach-step.ts), from 'climb', 'cruise' or 'descent'.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The approach inputs.
 * @returns Whether the phase is now 'approach'.
 */
function startApproachIfSignalled(
  s: PhaseState,
  t: SimTelemetry,
  nowMs: number,
  ctx: ApproachContext
): boolean {
  if (!approachSignalHolds(s.approach, t, ctx)) return false
  s.phase = 'approach'
  s.levelStreak = 0
  s.descentStreak = 0
  s.climbStreak = 0
  beginApproach(s.approach, t, nowMs, ctx)
  return true
}

/**
 * Taxiing after landing, stopped with every engine off: shutdown. The parking brake isn't asked: an aircraft can stop passing it
 * to the sim (the Fenix A320, decisions 2026-11-02), and with every engine off the aircraft isn't taxiing anyway. Only once the
 * flight has landed, so a stop with the engines off before departure (at the gate, or after a pushback fast enough to read as
 * taxi) is never taken for the end of the flight.
 *
 * @param s The draft state.
 * @param t This tick.
 * @param settings The auto-shutdown switch.
 */
function shutDownIfParked(s: PhaseState, t: SimTelemetry, settings: PhaseSettings): void {
  if (
    settings.autoShutdown &&
    s.phase === 'taxi' &&
    s.hasLanded &&
    t.groundSpeedMs < MOVING_MS &&
    !isAnyEngineRunning(t)
  ) {
    s.phase = 'shutdown'
  }
}

/**
 * Whether any engine is running. An engine the telemetry doesn't carry (a capture recorded before engines 2 to 4 were read)
 * counts as off.
 *
 * @param t This tick.
 * @returns True while at least one engine has combustion.
 */
function isAnyEngineRunning(t: SimTelemetry): boolean {
  return (
    t.engineCombustion1 ||
    t.engineCombustion2 === true ||
    t.engineCombustion3 === true ||
    t.engineCombustion4 === true
  )
}

/**
 * 'landing'/'taxi' -> 'climb' only once airborne for GO_AROUND_AIRBORNE_SAMPLES in a row; true while airborne at all, so the
 * caller skips its on-the-ground checks.
 *
 * @param s The draft state.
 * @param t This tick.
 * @returns Whether the aircraft is airborne.
 */
function goneAround(s: PhaseState, t: SimTelemetry): boolean {
  if (t.onGround) {
    s.airborneStreak = 0
    return false
  }
  s.airborneStreak += 1
  if (s.airborneStreak >= GO_AROUND_AIRBORNE_SAMPLES) {
    s.phase = 'climb'
    s.airborneStreak = 0
    s.levelStreak = 0
  }
  return true
}

/**
 * On the ground in 'climb'/'cruise' for GO_AROUND_AIRBORNE_SAMPLES in a row: a landing the machine missed. A bounce that outlasted
 * the go-around check, a flight resumed in that state, or a circuit that touched down straight from 'climb' without reaching
 * 'descent'. Back to 'landing', which reaches 'taxi' on speed as usual; one tick back on the runway just after liftoff is left alone.
 *
 * @param s The draft state.
 * @param t This tick.
 * @returns Whether the phase went back to 'landing'.
 */
function backOnGround(s: PhaseState, t: SimTelemetry): boolean {
  if (!t.onGround) {
    s.groundStreak = 0
    return false
  }
  s.groundStreak += 1
  if (s.groundStreak < GO_AROUND_AIRBORNE_SAMPLES) return false
  s.phase = 'landing'
  s.hasLanded = true
  s.groundStreak = 0
  s.levelStreak = 0
  s.descentStreak = 0
  s.climbStreak = 0
  return true
}

/**
 * Whether this tick becomes a track point: the first always, then one per phase-dependent interval.
 *
 * @param s The state after the tick.
 * @param t This tick.
 * @param nowMs When it was received, epoch ms.
 * @returns True when enough time has passed since the last point.
 */
function shouldRecord(s: PhaseState, t: SimTelemetry, nowMs: number): boolean {
  // The tick that ends the flight is always recorded: it is how the window showing the flight hears that it ended. Telemetry arrives
  // about once a second, a few milliseconds early as often as late, so waiting for the interval lost it on one flight in five.
  if (s.lastPointAtMs === null || s.phase === 'shutdown') return true
  const elapsedS = (nowMs - s.lastPointAtMs) / 1000
  let interval = 1
  if (s.phase === 'cruise') interval = CRUISE_TRACK_INTERVAL_S
  else if (s.phase === 'climb') interval = CLIMB_TRACK_INTERVAL_S
  else if (s.phase === 'descent' && t.altitudeAglM > DESCENT_APPROACH_AGL_M) {
    interval = DESCENT_HIGH_ALTITUDE_INTERVAL_S
  }
  return elapsedS >= interval
}
