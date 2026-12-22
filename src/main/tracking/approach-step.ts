/**
 * The approach phase's rules, as pure functions on the phase machine's state (winglog-backend's docs/plans/approach-phase.md; the rules are the
 * replay study's, docs/approach-study/proto.mjs, over 35 captures). `flight-phase-step.ts` calls these from its descent, cruise, climb and
 * approach handlers. Three signals start Approach, and any one is enough: near an airport and low; the gear down; BeyondATC's "Cleared Approach"
 * box. A sustained climb from Approach is a go-around and goes back to Climb. Nothing here reads the clock or a database: the nearest airport
 * and the box come in as inputs.
 */
import type { SimTelemetry } from '@shared/ipc'
import { greatCircleM, METRES_PER_NM } from '@shared/geo'
import { METRES_PER_FOOT } from '@shared/units'
import { LEVEL_VS_MS } from './flight-phase-step'

/** Within this distance of a runway end (and the box counts only within it too: Callum, 2026-11-22). */
const NEAR_AIRPORT_M = 15 * METRES_PER_NM
/** Below this height above the ground, for the near-and-low signal. */
const NEAR_LOW_AGL_M = 4000 * METRES_PER_FOOT
/** The Cleared Approach box and passing a fix of the selected approach both start Approach only below this height above the ground (Callum, 2026-12-01):
 *  ATC clears an approach from far out and high, and a hold at the IAF can be at any level. One constant for both. */
const START_MAX_AGL_M = 8000 * METRES_PER_FOOT
/** The aircraft has passed a fix of the selected approach when it comes within this distance of it (Callum, 2026-12-01; set from the captures). */
const FIX_PASS_M = 1 * METRES_PER_NM
/** The fix rule is armed once the aircraft has been seen farther than this from every fix of the approach, so a go-around over the final fixes, or a
 *  climb-out near the approach, is not taken for passing the first fix. */
const FIX_CLEAR_M = 3 * METRES_PER_NM
/** "Not climbing": vertical speed at or below this (m/s, about +200 fpm) ... */
const NOT_CLIMBING_VS_MS = 1
/** ... for this many 1 Hz samples in a row. */
const NOT_CLIMBING_SAMPLES = 10
/** Near-and-low counts only after the aircraft has come down this far in MSL altitude from its highest point since takeoff or the last go-around (metres). */
const DESCENT_DROP_M = 150
/** The gear lever must have been seen up this many airborne samples in a row before "down" counts (the Cessna's lever reads 0 while parked). */
const GEAR_UP_SAMPLES = 10
/** A go-around from Approach: a climb of at least this (m/s, about 500 fpm) ... */
const GO_AROUND_VS_MS = 2.5
/** ... for this many samples in a row. */
const GO_AROUND_SAMPLES = 10
/** It is logged only if the approach's lowest point was at or below this height above the ground (metres, 2,000 ft). */
const GO_AROUND_LOW_AGL_M = 2000 * METRES_PER_FOOT
/** ... and was this close to a runway end: low flying farther out is not an approach given up (Callum, 2026-12-22; the two real go-arounds
 *  were lowest at 0.4 and 0.2 nm). */
const GO_AROUND_NEAR_RUNWAY_M = 3 * METRES_PER_NM
/** Airborne samples before a touchdown counts as one, and the height it must have reached (a spawn flicker or a bounce is not). */
const TOUCHDOWN_MIN_AIR_SAMPLES = 3
const TOUCHDOWN_MIN_AIR_AGL_M = 10
/** After a touchdown, a climb-out must stay airborne this many samples (counting the one that left landing) before it is logged as a go-around (a long bounce is not). */
const AFTER_TOUCHDOWN_CONFIRM_SAMPLES = 10

/** The nearest runway end to a position, or null when none is near enough to know. */
export interface NearestAirport {
  icao: string
  distanceM: number
}

/** A fix of the selected approach, in flying order from its initial approach fix. */
export interface ApproachFix {
  ident: string
  lat: number
  lon: number
}

/** A go-around, as the machine reports it. */
export interface GoAround {
  /** When: the approach's lowest point, or the lift-off after a touchdown. Epoch ms. */
  atMs: number
  kind: 'approach' | 'afterTouchdown'
  /** The airport it was at, or null when none was known. */
  icao: string | null
}

/** What the approach rules remember between ticks. */
export interface ApproachMemory {
  /** Consecutive airborne samples at or below the "not climbing" vertical speed. */
  notClimbingSamples: number
  gearUpSamples: number
  /** The gear lever has been seen up in the air since the last touchdown or go-around. */
  gearUpSeen: boolean
  groundRun: number
  airRun: number
  airSinceMs: number | null
  airMaxAglM: number
  /** The last airborne run before the ground: its length and highest height, to tell a touchdown from a flicker. */
  lastAirRun: number
  lastAirMaxAglM: number
  /** The highest MSL altitude since takeoff, or since the last go-around. */
  highAltM: number
  /** Consecutive samples climbing at the go-around rate, in Approach. */
  climbSamples: number
  /** The approach's low point so far, of the samples that could be logged as a go-around (low enough and near enough to a runway): its height
   *  above the ground, when and where. Infinity and null before there is one. */
  lowAglM: number
  lowAtMs: number | null
  lowIcao: string | null
  /** The aircraft has been seen farther than FIX_CLEAR_M from every fix of the selected approach since the last touchdown, go-around or approach start: the fix rule is armed. */
  fixClear: boolean
  /** The BeyondATC box episode already used up (its start time, epoch ms). */
  boxUsedMs: number | null
  /** A climb-out after a touchdown, waiting to be confirmed as a go-around: since when, where, and how many airborne samples so far. */
  pendingAtMs: number | null
  pendingIcao: string | null
  pendingSamples: number
}

/** The approach rules' memory at the start of a flight. */
export const INITIAL_APPROACH_MEMORY: ApproachMemory = {
  notClimbingSamples: 0,
  gearUpSamples: 0,
  gearUpSeen: false,
  groundRun: 0,
  airRun: 0,
  airSinceMs: null,
  airMaxAglM: 0,
  lastAirRun: 0,
  lastAirMaxAglM: 0,
  highAltM: Number.NEGATIVE_INFINITY,
  climbSamples: 0,
  lowAglM: Number.POSITIVE_INFINITY,
  lowAtMs: null,
  lowIcao: null,
  fixClear: false,
  boxUsedMs: null,
  pendingAtMs: null,
  pendingIcao: null,
  pendingSamples: 0
}

/** What one tick of the approach rules is given. */
export interface ApproachContext {
  /** The nearest airport with a runway to this tick's position, asked at most once per tick and only when a rule needs it. */
  nearest: () => NearestAirport | null
  /** When the latest BeyondATC "Cleared Approach" episode started (epoch ms), or null. */
  boxEpisodeAtMs: number | null
  /** The fixes of the flight's selected approach (its transition's first leg onward), or null when none is selected or its legs are not known. While
   *  there are some, passing one starts Approach and the box does not. */
  fixes: readonly ApproachFix[] | null
  /** Whether the selected approach was chosen by the pilot and not only suggested by WingLog: only then is the box switched off (D4). */
  fixesChosen: boolean
}

/**
 * @param lookup Finds the nearest airport to a position.
 * @param t This tick.
 * @param boxEpisodeAtMs When the latest "Cleared Approach" episode started, or null.
 * @param fixes The selected approach's fixes, or null when they are not known.
 * @param fixesChosen Whether the pilot chose that approach (and not WingLog's suggestion).
 * @returns The context, whose `nearest` runs the lookup only on first use.
 */
export function approachContext(
  lookup: (lat: number, lon: number) => NearestAirport | null,
  t: SimTelemetry,
  boxEpisodeAtMs: number | null,
  fixes: readonly ApproachFix[] | null = null,
  fixesChosen = true
): ApproachContext {
  let asked = false
  let found: NearestAirport | null = null
  return {
    nearest: () => {
      if (!asked) {
        asked = true
        found = lookup(t.latitude, t.longitude)
      }
      return found
    },
    boxEpisodeAtMs,
    fixes: fixes !== null && fixes.length > 0 ? fixes : null,
    fixesChosen
  }
}

/**
 * Whether a flight picked up in the air should start in Approach: within 15 nm of an airport, below 4,000 ft AGL and descending.
 *
 * @param t The sample the tracking starts on.
 * @param nearest The nearest airport to it, or null when none is known.
 * @returns True when it starts in Approach.
 */
export function seedsApproach(t: SimTelemetry, nearest: NearestAirport | null): boolean {
  return (
    nearest !== null &&
    nearest.distanceM <= NEAR_AIRPORT_M &&
    t.altitudeAglM <= NEAR_LOW_AGL_M &&
    t.verticalSpeedMs < -LEVEL_VS_MS
  )
}

/**
 * Updates the running counts every tick, whatever the phase: not-climbing time, the gear lever, the highest altitude, the runs of air and ground.
 *
 * @param m The memory, changed in place.
 * @param t This tick.
 * @param nowMs When it was received, epoch ms.
 */
export function trackSignals(m: ApproachMemory, t: SimTelemetry, nowMs: number): void {
  if (t.onGround) {
    onTheGround(m)
    return
  }
  m.groundRun = 0
  m.airRun += 1
  if (m.airRun === 1) m.airSinceMs = nowMs
  m.airMaxAglM = Math.max(m.airMaxAglM, t.altitudeAglM)
  m.highAltM = Math.max(m.highAltM, t.altitudeM)
  m.notClimbingSamples = t.verticalSpeedMs <= NOT_CLIMBING_VS_MS ? m.notClimbingSamples + 1 : 0
  m.gearUpSamples = t.gearHandlePosition === 0 ? m.gearUpSamples + 1 : 0
  if (m.gearUpSamples >= GEAR_UP_SAMPLES) m.gearUpSeen = true
}

/**
 * One ground sample: the run of air before it is kept, a real touchdown starts the gear memory again, and the climb counts end.
 *
 * @param m The memory, changed in place.
 */
function onTheGround(m: ApproachMemory): void {
  m.groundRun += 1
  if (m.airRun > 0) {
    m.lastAirRun = m.airRun
    m.lastAirMaxAglM = m.airMaxAglM
  }
  m.airRun = 0
  m.airMaxAglM = 0
  if (
    m.groundRun === 1 &&
    m.lastAirRun >= TOUCHDOWN_MIN_AIR_SAMPLES &&
    m.lastAirMaxAglM >= TOUCHDOWN_MIN_AIR_AGL_M
  ) {
    m.gearUpSeen = false
    m.gearUpSamples = 0
    m.lastAirRun = 0
    // The height flown before this landing says nothing about what follows it, even when the touch is too short to reset it below.
    m.highAltM = Number.NEGATIVE_INFINITY
  }
  m.notClimbingSamples = 0
  m.climbSamples = 0
  m.fixClear = false
  m.lowAglM = Number.POSITIVE_INFINITY
  if (m.groundRun >= 3) m.highAltM = Number.NEGATIVE_INFINITY
}

/**
 * @param t This tick.
 * @param fixes The approach's fixes.
 * @returns The distance to the nearest of them, metres.
 */
function nearestFixM(t: SimTelemetry, fixes: readonly ApproachFix[]): number {
  const here = { lat: t.latitude, lon: t.longitude }
  return Math.min(...fixes.map((fix) => greatCircleM(here, fix)))
}

/**
 * @param t A sample.
 * @returns True at the position the sim reports while loading: (0, 0) or (0, 90), within 0.01 degrees (flights 253, 256).
 */
function atLoadingPosition(t: SimTelemetry): boolean {
  return Math.abs(t.latitude) < 0.01 && (Math.abs(t.longitude) < 0.01 || Math.abs(t.longitude - 90) < 0.01)
}

/**
 * Arms the fix rule once the aircraft has been seen well away from every fix of the selected approach. Every tick.
 *
 * @param m The memory, changed in place.
 * @param t This tick.
 * @param ctx The approach's fixes.
 */
export function trackFixes(m: ApproachMemory, t: SimTelemetry, ctx: ApproachContext): void {
  // A loading position ((0, 0), (0, 90)) is far from every fix and must not arm the rule.
  if (t.onGround || ctx.fixes === null || m.fixClear || atLoadingPosition(t)) return
  if (nearestFixM(t, ctx.fixes) > FIX_CLEAR_M) m.fixClear = true
}

/**
 * Whether any of the signals starts Approach this tick. With a selected approach whose fixes are known, passing one of its fixes is the first
 * signal and the Cleared Approach box is not a signal at all (Callum, 2026-12-01); gear and near-and-low stay as late backstops. Without one,
 * the three signals are as before.
 *
 * @param m The memory.
 * @param t This tick.
 * @param ctx The nearest airport and the box.
 * @returns True when Approach starts.
 */
export function approachSignalHolds(m: ApproachMemory, t: SimTelemetry, ctx: ApproachContext): boolean {
  if (m.notClimbingSamples < NOT_CLIMBING_SAMPLES) return false
  if (passedAFix(m, t, ctx)) return true
  const lowEnough = t.altitudeAglM <= NEAR_LOW_AGL_M
  const gearDown = m.gearUpSeen && t.gearHandlePosition === 1
  const boxArmed = boxIsReady(m, t, ctx)
  if (!lowEnough && !gearDown && !boxArmed) return false
  const near = ctx.nearest()
  // An unknown distance (no airport within the lookup's range, or a loading position) lets the gear and the box count, and not the airport.
  const withinRange = near === null || near.distanceM <= NEAR_AIRPORT_M
  const nearAndLow = near !== null && withinRange && lowEnough && m.highAltM - t.altitudeM >= DESCENT_DROP_M
  return nearAndLow || (gearDown && withinRange) || (boxArmed && withinRange)
}

/**
 * @param m The memory.
 * @param t This tick.
 * @param ctx The selected approach's fixes.
 * @returns True when the fix rule is armed, the aircraft is below the start height and within passing distance of a fix of the selected approach.
 */
function passedAFix(m: ApproachMemory, t: SimTelemetry, ctx: ApproachContext): boolean {
  return (
    ctx.fixes !== null &&
    m.fixClear &&
    t.altitudeAglM <= START_MAX_AGL_M &&
    nearestFixM(t, ctx.fixes) <= FIX_PASS_M
  )
}

/**
 * @param m The memory.
 * @param t This tick.
 * @param ctx The box's latest episode, and whether the pilot chose an approach whose fixes are known (then the box is no signal).
 * @returns True when an episode of the Cleared Approach box is waiting to be used and the aircraft is below the height it counts from.
 */
function boxIsReady(m: ApproachMemory, t: SimTelemetry, ctx: ApproachContext): boolean {
  if (ctx.fixes !== null && ctx.fixesChosen) return false
  const armed = ctx.boxEpisodeAtMs !== null && ctx.boxEpisodeAtMs !== m.boxUsedMs
  return armed && t.altitudeAglM <= START_MAX_AGL_M
}

/**
 * Starts Approach: the lowest point so far is this sample, and the box episode in view is used up.
 *
 * @param m The memory, changed in place.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The nearest airport and the box.
 */
export function beginApproach(m: ApproachMemory, t: SimTelemetry, nowMs: number, ctx: ApproachContext): void {
  m.climbSamples = 0
  m.lowAglM = Number.POSITIVE_INFINITY
  m.fixClear = false
  if (ctx.boxEpisodeAtMs !== null) m.boxUsedMs = ctx.boxEpisodeAtMs
  noteLowest(m, t, nowMs, ctx)
}

/**
 * Remembers this sample as the approach's low point when it is the lowest yet of those that could be logged as a go-around: low enough and
 * near enough to a runway. A lower one over a ridge farther out must not stand for the go-around at the field.
 *
 * @param m The memory, changed in place.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The nearest airport.
 */
function noteLowest(m: ApproachMemory, t: SimTelemetry, nowMs: number, ctx: ApproachContext): void {
  if (t.altitudeAglM >= m.lowAglM || t.altitudeAglM > GO_AROUND_LOW_AGL_M) return
  const near = ctx.nearest()
  if (near === null || near.distanceM > GO_AROUND_NEAR_RUNWAY_M) return
  m.lowAglM = t.altitudeAglM
  m.lowAtMs = nowMs
  m.lowIcao = near.icao
}

/** What a tick in Approach decided. */
export interface ApproachStep {
  outcome: 'stay' | 'touchdown' | 'goAround'
  /** For a go-around: the one to log, or null when the approach never got low enough to count. */
  goAround: GoAround | null
}

/**
 * One tick in Approach: touchdown, a go-around, or staying. Level flight stays Approach (vectors at 3,000 ft are normal).
 *
 * @param m The memory, changed in place.
 * @param t This tick.
 * @param nowMs When it was received.
 * @param ctx The nearest airport and the box.
 * @returns What happened.
 */
export function stepApproach(
  m: ApproachMemory,
  t: SimTelemetry,
  nowMs: number,
  ctx: ApproachContext
): ApproachStep {
  if (t.onGround) return { outcome: 'touchdown', goAround: null }
  // An episode that arrives while already in Approach is used up at once: it must not bring Approach back after a go-around.
  if (ctx.boxEpisodeAtMs !== null) m.boxUsedMs = ctx.boxEpisodeAtMs
  noteLowest(m, t, nowMs, ctx)
  m.climbSamples = t.verticalSpeedMs >= GO_AROUND_VS_MS ? m.climbSamples + 1 : 0
  if (m.climbSamples < GO_AROUND_SAMPLES) return { outcome: 'stay', goAround: null }
  const logged = m.lowAtMs !== null ? { atMs: m.lowAtMs, kind: 'approach' as const, icao: m.lowIcao } : null
  // The go-around starts the memory again: the highest point is here, and the gear lever has to be seen up again.
  m.highAltM = t.altitudeM
  m.lowAglM = Number.POSITIVE_INFINITY
  m.lowAtMs = null
  m.lowIcao = null
  m.climbSamples = 0
  m.gearUpSeen = false
  m.gearUpSamples = 0
  m.fixClear = false
  return { outcome: 'goAround', goAround: logged }
}

/**
 * Notes a climb-out from 'landing' as a go-around waiting to be confirmed (the aircraft touched down and took off again).
 *
 * @param m The memory, changed in place.
 * @param ctx The nearest airport.
 */
export function notePendingAfterTouchdown(m: ApproachMemory, ctx: ApproachContext): void {
  m.pendingAtMs = m.airSinceMs
  m.pendingIcao = ctx.nearest()?.icao ?? null
  m.pendingSamples = 0
}

/**
 * Confirms or drops a climb-out waiting to be a go-around after a touchdown: back on the ground (a bounce) drops it; staying airborne long
 * enough logs it.
 *
 * @param m The memory, changed in place.
 * @param t This tick.
 * @returns The go-around to log this tick, or null.
 */
export function settleAfterTouchdown(m: ApproachMemory, t: SimTelemetry): GoAround | null {
  if (m.pendingAtMs === null) return null
  if (t.onGround) {
    m.pendingAtMs = null
    return null
  }
  m.pendingSamples += 1
  if (m.pendingSamples < AFTER_TOUCHDOWN_CONFIRM_SAMPLES) return null
  const goAround: GoAround = { atMs: m.pendingAtMs, kind: 'afterTouchdown', icao: m.pendingIcao }
  m.pendingAtMs = null
  return goAround
}
