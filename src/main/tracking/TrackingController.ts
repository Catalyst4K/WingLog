/**
 * Tracks one flight at a time: feeds each sim tick to the phase machine (FlightRecorder), records
 * the track and the touchdowns, and completes the flight in the database. Emits what the live
 * map and the BeyondATC features listen to (point, phaseChanged, completed).
 */
import { runLogged } from '../logging/run-logged'
import { logger } from '../logging/logger'
import { EventEmitter } from 'node:events'
import type { ActiveTracking, FlightPhase, NewTrackPoint, SimTelemetry, TrackPoint } from '@shared/ipc'
import { t } from '../i18n'
import { nearestAirport } from '../airports/airport-search'
import { greatCircleNm, type LatLon } from '@shared/geo'
import { nearestVendoredRunway } from '../airports/nearest-runway'
import type { PausedInterval } from '@shared/ipc'
import type { FlightStore } from './flight-store'
import type { SimAirfieldMatch } from '../airports/sim-airfield'
import type { SimConnectSource, TouchdownSeverity } from '../sim/SimConnectSource'
import { FlightRecorder, MOVING_MS } from './FlightRecorder'
import type { ApproachFix, GoAround } from './approach-step'
import { seedPhaseFromTelemetry } from './free-flight'
import { landingRunwayResolver } from '../airports/landing-runway'
import { buildLandingRecord } from './landing-capture'
import { initialTouchdownState, touchdownStep, type TouchdownState } from './touchdown-step'
import {
  isPhysicallyImpossibleJump,
  RESUME_CLEANUP_CONSTANTS,
  type TrackCleanupResult
} from './resume-cleanup'
import { isOnRunway } from './runway-check'
import { deriveFlownRouteJson } from './route-simplify'

/** Track points kept in memory while the database refuses writes: about seven hours at one every 5 s. */
const MAX_UNSAVED_POINTS = 5_000
const STORAGE_FAILURE_LOG_INTERVAL_MS = 60_000
// How long a cached touchdownSeverity reading (SimConnectService's high-rate stream, v1.2
// Part 1) stays usable after it arrives, before detectTouchdown falls back to
// previousTelemetry instead. The high-rate stream detects ground contact from its own,
// far denser sampling, so its reading should arrive at essentially the same real-world
// moment as (or fractionally before) the primary 1 Hz stream's own onGround edge that
// triggers detectTouchdown — this window is generous slack for event-loop/IPC jitter, not
// an attempt to correlate two different touchdowns.
const TOUCHDOWN_SEVERITY_FRESHNESS_MS = 3_000
// How far from the touchdown position to look for the airport it happened at
// (nearestAirport, airport-search.ts) before falling back to the flight's filed arrival —
// generous enough to cover a long runway's far end or a touchdown just short of the
// threshold, tight enough not to pick up a different nearby field.
const LANDING_ICAO_SEARCH_RADIUS_NM = 5
// The phases a climb that is the liftoff comes from (OFF time): from the takeoff roll, or a liftoff the roll wasn't seen for (no
// runway known, or a flight first seen in the air and climbing). A climb from cruise (a step climb), the approach (a go-around)
// or a landing (a touch-and-go) is not one (flight-447-notes D1, 2026-12-04).
const LIFTOFF_FROM: ReadonlySet<FlightPhase> = new Set<FlightPhase>([
  'preflight',
  'pushback',
  'taxi',
  'takeoff'
])

/**
 * @param at A sim tick, or a stored track point.
 * @returns Where the aircraft was.
 */
function positionOf(at: { latitude: number; longitude: number }): LatLon {
  return { lat: at.latitude, lon: at.longitude }
}

interface TrackingControllerEvents {
  point: [TrackPoint]
  /** Saving the track started failing (true) or works again (false): a full disk. Emitted on the change only. */
  storageProblem: [boolean]
  /** Emitted whenever a resume-cleanup pass (resume-cleanup.ts) actually changes something
   *  — a point newly excluded, or retagged with a new resumeSegment — carrying every
   *  affected point at its now-current values, so a live map (already holding the earlier,
   *  since-corrected copies pushed via 'point') can patch them in place rather than wait
   *  for flight completion to see the trail redraw correctly. */
  pointsUpdated: [TrackPoint[]]
  /** Emitted whenever a flight reaches 'completed' — auto shutdown detection or a manual
   *  finish() alike — so main/index.ts can trigger a background cloud sync
   *  (winglog-backend/docs/plans/cloud-sync-v2.md #3) without this class needing to
   *  know anything about sync itself. */
  completed: [number]
  /** A flight's tracking has started (start, startFree or resume), so a recording can begin. */
  started: [number]
  /** Tracking was cancelled mid-flight (stop()), as opposed to completed. */
  stopped: [number]
  /** The phase machine moved from one phase to another, with the tick that moved it. Includes
   *  ticks not stored as track points (the dev build's diagnostic log). */
  phaseChanged: [{ from: FlightPhase; to: FlightPhase; telemetry: SimTelemetry }]
}

/**
 * Bridges live SimConnectService telemetry to FlightRecorder's phase detection and
 * persistence — one flight tracked at a time, matching the app's single-window,
 * single-active-flight model. Subscribes to SimConnectService once at construction and
 * stays subscribed regardless of whether a flight is currently being tracked, so start()
 * doesn't race a telemetry tick that arrived just before it.
 *
 * Constructor takes a SimConnectSource, not the concrete SimConnectService class — the
 * structural interface both SimConnectService and ReplaySimConnectService satisfy, per
 * winglog-backend's docs/plans/flight-replay-harness.md Phase 3. main/index.ts is the
 * only place that decides which concrete implementation gets constructed.
 */
export class TrackingController extends EventEmitter<TrackingControllerEvents> {
  private recorder: FlightRecorder | undefined
  private offRecorded = false
  private fuelOutFinalized = false
  // Landing capture (winglog-backend's docs/plans/multiple-landings.md) — keyed off the
  // raw telemetry.onGround false->true edge directly, independent of the phase machine's
  // own descent -> landing transition, which has real holes for circuit flying (a tight
  // circuit that never holds level for ten seconds never reaches 'descent' at all).
  // landingSeq is 0 until the first touchdown, then increments per touchdown captured —
  // it, not a boolean, is what lets every touchdown get its own row instead of only the
  // first. touchdown is touchdown-step.ts's state, which decides which ticks are touchdowns.
  private landingSeq = 0
  private touchdown: TouchdownState = initialTouchdownState()
  // True only for a flight started via startFree() — gates the arrival-resolution behaviour
  // below to free flights (free-flight-tracking.md's "Arrival is resolved, not filed") so a
  // normally dispatched flight keeps its filed arr_icao exactly as before, even on a real
  // diversion (a separate, already-known gap this doesn't touch).
  private isFreeFlight = false
  // Where the aircraft was when the pilot or the sim set a free flight's arrival after its last touchdown: finishing keeps that
  // arrival while the aircraft is still there (resolveFreeFlightArrival). Cleared by the next touchdown.
  private arrivalSetAt: LatLon | undefined
  // Mirrors FlightRecorder's own `paused` flag — detectTouchdown needs the same guard the
  // phase machine applies internally, since it now runs independently of it.
  private paused = false
  private autoFinish = true
  // Real wall-clock spans the sim reported itself paused this session — used to keep
  // completeFlight's block/air-time stats from counting time the aircraft wasn't actually
  // going anywhere (see flight-repo.ts's own completeFlight comment). In-memory only, same
  // as offRecorded/onRecorded/fuelOutFinalized above: a pause that happened before an
  // app/process restart can't be recovered here, which is fine — that's a full resume, a
  // different scenario (winglog-backend's docs/plans/done/resume-track-cleanup.md), not an
  // in-session pause.
  private pausedIntervals: PausedInterval[] = []
  private openPauseStartIso: string | undefined
  // Live-jump detection for resume-cleanup.ts's Phase 2 (winglog-backend's docs/plans/resume-track-cleanup.md): cheap,
  // incremental, and separate from the full pass at completion. lastPersistedPoint lets each new sample be checked against
  // just its one predecessor (Rule 2 is a per-pair test) without re-scanning the flight on every tick.
  // resumeWindowDeadlineMs only tells when a window has timed out with nothing resolving it (Case C); the jump check itself
  // runs unconditionally (see resume-cleanup.ts).
  private lastPersistedPoint: TrackPoint | undefined
  private resumeWindowDeadlineMs: number | undefined
  // The raw tick immediately before the current one: every tick, not just persisted ones (unlike lastPersistedPoint above,
  // which skips what a phase's downsampling drops). landing-capture.ts's buildLandingRecord needs this exact predecessor for
  // a more honest touchdown vertical speed than the touchdown tick's own value (flight-replay-harness.md).
  private previousTelemetry: SimTelemetry | undefined
  // Latest touchdown-severity reading from SimConnectService's high-rate stream (v1.2 Part
  // 1), with the wall-clock time it arrived — undefined for a replayed flight (never
  // emitted) or before the high-rate stream has captured anything yet this session.
  // Time-windowed rather than cleared on every telemetry tick: it must survive from the
  // moment it arrives (fractionally before the primary stream's own touchdown edge) until
  // detectTouchdown actually fires for the same touchdown.
  private lastTouchdownSeverity: { result: TouchdownSeverity; atMs: number } | undefined
  // Track points the database refused, oldest first (see saveTrackPoint), and when saving started failing.
  private readonly unsavedPoints: NewTrackPoint[] = []
  private storageFailingSinceMs: number | undefined
  private lastStorageFailureLoggedMs = 0

  /** Settings → Tracking → "Finish flights automatically" — see FlightRecorder.setAutoShutdown.
   *  Applied every telemetry tick, so a change takes effect mid-flight.
   *
   * @param enabled Whether shutdown at the stand finishes the flight.
   */
  setAutoFinish(enabled: boolean): void {
    this.autoFinish = enabled
  }

  constructor(
    private readonly store: FlightStore,
    private readonly simConnectService: SimConnectSource,
    /** Asks the sim which airfield/runway a touchdown was on, for fields the vendored
     *  airport list doesn't know (landing-airfield-from-sim.md). Omitted in tests and in
     *  replay mode, where there's no live sim to ask. */
    private readonly resolveSimAirfield?: (
      lat: number,
      lon: number,
      headingTrueDeg: number
    ) => Promise<SimAirfieldMatch | null>
  ) {
    super()
    this.simConnectService.on('touchdownSeverity', (result) => {
      this.lastTouchdownSeverity = { result, atMs: Date.now() }
    })
    this.simConnectService.on('telemetry', (telemetry) => this.handleTelemetrySafely(telemetry))
    this.simConnectService.on('paused', (paused) => {
      this.paused = paused
      this.recorder?.setPaused(paused)
      if (!this.recorder) return
      const nowIso = new Date().toISOString()
      if (paused) {
        this.openPauseStartIso ??= nowIso
      } else if (this.openPauseStartIso) {
        this.pausedIntervals.push({ startIso: this.openPauseStartIso, endIso: nowIso })
        this.openPauseStartIso = undefined
      }
    })
  }

  /**
   * One telemetry sample, from the sim. Nothing in here may throw into the sim's event emitter: an
   * uncaught error in the main process shows Electron's blocking error dialog, which froze tracking
   * until someone clicked it (a full disk, 2026-10-16: seven hours of an overnight flight lost).
   * A failure is logged and the next sample tries again.
   *
   * @param telemetry The sample.
   */
  private handleTelemetrySafely(telemetry: SimTelemetry): void {
    try {
      this.handleTelemetry(telemetry)
    } catch (error) {
      this.logStorageFailure(error)
    }
  }

  /**
   * Stores a sampled point and tells the live views about it, and about any that were waiting.
   *
   * @param point The point the recorder sampled.
   */
  private recordPoint(point: NewTrackPoint): void {
    for (const saved of this.saveTrackPoint(point)) {
      this.emit('point', saved)
      this.checkForLiveJump(saved)
    }
  }

  /**
   * Saves a track point, or keeps it in memory when the database refuses it (a full disk, a locked
   * file), so the track picks up in order, with nothing missing, once writes work again.
   *
   * @param point The point to store.
   * @returns The points stored by this call, oldest first: just this one normally, several when
   *   earlier ones were waiting, none while writes are failing.
   */
  private saveTrackPoint(point: NewTrackPoint): TrackPoint[] {
    this.unsavedPoints.push(point)
    if (this.unsavedPoints.length > MAX_UNSAVED_POINTS) this.unsavedPoints.shift()
    const saved: TrackPoint[] = []
    try {
      while (this.unsavedPoints.length > 0) {
        saved.push(this.store.addTrackPoint(this.unsavedPoints[0]))
        this.unsavedPoints.shift()
      }
    } catch (error) {
      this.logStorageFailure(error)
      return saved
    }
    if (this.storageFailingSinceMs !== undefined) {
      logger.warn(
        `[tracking] saving works again after ${Math.round((Date.now() - this.storageFailingSinceMs) / 1000)}s`
      )
      this.storageFailingSinceMs = undefined
      this.emit('storageProblem', false)
    }
    return saved
  }

  /**
   * Logs a failed save, the first time and then once a minute, so a full disk doesn't fill the log
   * (every sample fails the same way).
   *
   * @param error What failed.
   */
  private logStorageFailure(error: unknown): void {
    const now = Date.now()
    if (this.storageFailingSinceMs === undefined) {
      this.storageFailingSinceMs = now
      this.emit('storageProblem', true)
    }
    if (now - this.lastStorageFailureLoggedMs < STORAGE_FAILURE_LOG_INTERVAL_MS) return
    this.lastStorageFailureLoggedMs = now
    logger.error(
      `[tracking] could not save flight data (${this.unsavedPoints.length} points waiting in memory): ${String(error)}`
    )
  }

  /**
   * Records the OFF time on the flight's first climb from the ground (LIFTOFF_FROM). A flight first seen in the air, level or on
   * approach, has no liftoff to record: its first step climb, go-around or touch-and-go is not one (flight-447-notes D1).
   *
   * @param before The phase before this tick.
   * @param after The phase after it.
   */
  private recordOffAtLiftoff(before: FlightPhase, after: FlightPhase): void {
    if (!this.recorder || this.offRecorded || after !== 'climb' || !LIFTOFF_FROM.has(before)) return
    this.offRecorded = true
    this.store.recordOff(this.recorder.getFlightId())
  }

  private handleTelemetry(telemetry: SimTelemetry): void {
    if (!this.recorder) return
    const previousTelemetry = this.previousTelemetry
    this.previousTelemetry = telemetry
    this.recorder.setAutoShutdown(this.autoFinish)
    const phaseBefore = this.recorder.getPhase()
    const result = this.recorder.ingest(telemetry, new Date())
    if (result.phase !== phaseBefore)
      this.emit('phaseChanged', { from: phaseBefore, to: result.phase, telemetry })

    // The value startFlight wrote at tracking-start is provisional (see finalizeFuelOut): corrected at the aircraft's first
    // ground movement (off-blocks), when ground fuel service is over. Not on leaving 'preflight', which also fires on engine
    // combustion alone, and a stale post-reload tick can report that too: the phase flipped to 'pushback' 26s in, stationary,
    // locking in a leftover 10,184 kg before the sim settled to 3,000 kg and GSX refuelled, so "burn" exceeded the load.
    // Airborne without ever seeing that (tracking started in the air) is the fallback.
    const movedOnGround = telemetry.onGround && telemetry.groundSpeedMs > MOVING_MS && !telemetry.slewActive
    if ((movedOnGround || !telemetry.onGround) && result.phase !== 'preflight' && !this.fuelOutFinalized) {
      this.fuelOutFinalized = true
      this.store.finalizeFuelOut(this.recorder.getFlightId(), telemetry.fuelTotalKg)
    }

    this.recordOffAtLiftoff(phaseBefore, result.phase)

    // Independent of the phase machine's own descent -> landing edge — keyed off the raw
    // telemetry directly so a circuit that never reaches 'descent' still gets its
    // touchdown captured (winglog-backend's docs/plans/multiple-landings.md). Guarded
    // the same way FlightRecorder.ingest guards phase advancement, since a slew teleport
    // or a paused sim can otherwise report a nonsensical onGround flip.
    if (!this.paused && !telemetry.slewActive) {
      this.detectTouchdown(telemetry, previousTelemetry)
    }

    this.saveGoAround(this.recorder.getFlightId(), result.goAround)

    if (result.point) this.recordPoint(result.point)

    if (result.phase === 'shutdown') {
      const flightId = this.recorder.getFlightId()
      this.resolveFreeFlightArrival(flightId, telemetry)
      this.store.completeFlight(flightId, telemetry.fuelTotalKg, this.closedPauseIntervals())
      this.snapshotGsxInvoices(flightId)
      this.runTrackCleanup(flightId)
      this.deriveFlownRoute(flightId)
      this.recorder = undefined
      this.emit('completed', flightId)
    }
  }

  /**
   * Saves a go-around the phase machine found on the flight. A failure is logged and goes no further: it must never stop the tracking.
   *
   * @param flightId The flight.
   * @param goAround The go-around this tick found, if any.
   */
  private saveGoAround(flightId: number, goAround: GoAround | undefined): void {
    if (!goAround) return
    try {
      this.store.addGoAround(flightId, {
        atUtc: new Date(goAround.atMs).toISOString(),
        kind: goAround.kind,
        icao: goAround.icao
      })
    } catch (error) {
      logger.error(`[tracking] could not save a go-around: ${String(error)}`)
    }
  }

  /**
   * Captures a touchdown on the raw telemetry.onGround false->true edge, independent of
   * the phase machine (winglog-backend's docs/plans/multiple-landings.md) — called for
   * every tick while a flight is tracked (guarded by the caller against pause/slew).
   * Which ticks count is touchdown-step.ts's rule.
   *
   * @param telemetry This tick.
   * @param previousTelemetry The tick before it, for the touchdown's vertical speed.
   */
  private detectTouchdown(telemetry: SimTelemetry, previousTelemetry: SimTelemetry | undefined): void {
    if (!this.recorder) return
    if (!touchdownStep(this.touchdown, telemetry)) return

    const flightId = this.recorder.getFlightId()
    // Last-wins, not first: air_minutes should span first liftoff -> *final* touchdown,
    // not stop counting at the first one a circuit flies.
    this.store.recordOn(flightId)
    this.landingSeq += 1
    this.arrivalSetAt = undefined
    const flight = this.store.getFlight(flightId)
    if (!flight) return
    // This touchdown's own airport, not assumed to be the flight's filed arrival — a
    // circuit, a diversion, or a free flight can land somewhere else. Falls back to
    // arr_icao when nothing vendored is close enough to resolve.
    const resolvedIcao = nearestAirport(
      telemetry.latitude,
      telemetry.longitude,
      LANDING_ICAO_SEARCH_RADIUS_NM
    )
    const seq = this.landingSeq
    const touchdownTsUtc = new Date().toISOString()
    // Consumed once per touchdown — a reading recent enough for *this* one must not linger
    // to be mistaken for the next (touchdown-step.ts's own hysteresis
    // already keeps real touchdowns further apart than TOUCHDOWN_SEVERITY_FRESHNESS_MS, but
    // clearing it is cheap insurance against relying on that timing alone).
    const touchdownSeverity =
      this.lastTouchdownSeverity &&
      Date.now() - this.lastTouchdownSeverity.atMs <= TOUCHDOWN_SEVERITY_FRESHNESS_MS
        ? this.lastTouchdownSeverity.result
        : undefined
    this.lastTouchdownSeverity = undefined
    const landingIcao = resolvedIcao ?? flight.arrIcao
    const record = buildLandingRecord(
      flightId,
      seq,
      landingIcao,
      telemetry,
      touchdownTsUtc,
      // The sim's own runways first, when cached for this airport: that is where the aircraft actually was.
      landingRunwayResolver(this.store.listRunways(landingIcao)),
      previousTelemetry,
      touchdownSeverity
    )
    this.store.addLanding(record)
    // No runway from the vendored data — a scenery add-on, a closed field, a strip missing
    // from OurAirports (the Kai Tak touch-and-go landed on a nearby heliport's code with no
    // runway). The sim knows those; ask it and upgrade the row once it answers.
    if (record.runwayIdent === null) {
      runLogged(
        'landing runway upgrade',
        this.upgradeLandingFromSim(
          flightId,
          seq,
          telemetry,
          touchdownTsUtc,
          previousTelemetry,
          touchdownSeverity
        )
      )
    }
    // A free flight's arr_icao is a placeholder ('ZZZZ' or an unconfirmed guess) until
    // something real is known — the touchdown position is that first real signal
    // (free-flight-tracking.md's "Arrival is resolved, not filed"). A dispatched flight's
    // filed arrival is left alone even when this resolves to somewhere else (a real
    // diversion), a separate, already-known gap this isn't scoped to fix.
    if (this.isFreeFlight && resolvedIcao) this.store.setArrIcao(flightId, resolvedIcao)
  }

  /** Replaces a landing's airfield/runway (and everything derived from the runway) with the
   *  sim's answer when it has one. The touchdown itself was already recorded from vendored
   *  data, so a missing, slow or failing sim just leaves that record as it was.
   *
   * @param flightId The flight.
   * @param seq Which of its landings.
   * @param telemetry The touchdown tick.
   * @param touchdownTsUtc When it touched down, ISO UTC.
   * @param previousTelemetry The tick before it.
   * @param touchdownSeverity The high-rate stream's reading, if any.
   */
  private async upgradeLandingFromSim(
    flightId: number,
    seq: number,
    telemetry: SimTelemetry,
    touchdownTsUtc: string,
    previousTelemetry: SimTelemetry | undefined,
    touchdownSeverity: TouchdownSeverity | undefined
  ): Promise<void> {
    if (!this.resolveSimAirfield) return
    try {
      const match = await this.resolveSimAirfield(
        telemetry.latitude,
        telemetry.longitude,
        telemetry.headingTrueDeg
      )
      if (!match) return
      this.store.addLanding(
        buildLandingRecord(
          flightId,
          seq,
          match.icao,
          telemetry,
          touchdownTsUtc,
          () => match.runway,
          previousTelemetry,
          touchdownSeverity
        )
      )
      // Free flight: the arrival was set from the (wrong) vendored guess — correct it, but
      // only while this is still the latest touchdown, so a late answer never overwrites a
      // later landing's arrival, nor a destination the pilot has corrected since (arrivalSetAt).
      const stillLatest = this.recorder?.getFlightId() === flightId && this.landingSeq === seq
      if (this.isFreeFlight && stillLatest && !this.arrivalSetAt) {
        this.store.setArrIcao(flightId, match.icao)
        this.arrivalSetAt = positionOf(telemetry)
      }
    } catch {
      // Best effort only.
    }
  }

  /** Re-resolves a free flight's arrival at completion, in case of a taxi to a different
   *  field after the final touchdown already set one — must run before completeFlight,
   *  which copies arr_icao into aircraft.current_icao. An arrival the pilot or the sim set
   *  after that touchdown is kept unless the aircraft has since moved to another field,
   *  taken to mean further than the landing airport search reaches. A no-op for a
   *  dispatched flight or when there's no live telemetry to resolve from (finish() called
   *  with the sim disconnected).
   *
   * @param flightId The flight.
   * @param telemetry The latest tick, or undefined with no sim.
   */
  private resolveFreeFlightArrival(flightId: number, telemetry: SimTelemetry | undefined): void {
    if (!this.isFreeFlight || !telemetry) return
    const here = positionOf(telemetry)
    if (this.arrivalSetAt && greatCircleNm(this.arrivalSetAt, here) <= LANDING_ICAO_SEARCH_RADIUS_NM) return
    const icao = nearestAirport(telemetry.latitude, telemetry.longitude, LANDING_ICAO_SEARCH_RADIUS_NM)
    if (icao) this.store.setArrIcao(flightId, icao)
  }

  /** `pausedIntervals` plus whatever pause is still open at completion time (the user can
   *  hit "Finish now" while paused) — closed off at "now" so it's still counted.
   *
   * @returns Every pause, the open one ending now.
   */
  private closedPauseIntervals(): PausedInterval[] {
    if (!this.openPauseStartIso) return this.pausedIntervals
    return [...this.pausedIntervals, { startIso: this.openPauseStartIso, endIso: new Date().toISOString() }]
  }

  getActive(): ActiveTracking | undefined {
    return this.recorder
      ? { flightId: this.recorder.getFlightId(), phase: this.recorder.getPhase() }
      : undefined
  }

  /**
   * BeyondATC's "Cleared Approach" box has appeared (a new episode: 90 s or more since it was last shown). Heard only by the flight being
   * tracked, and only from now on: an episode from before tracking started is ignored, and the recorder starts with none. It is one of the
   * approach phase's three signals (approach-step.ts).
   *
   * @param startedAtMs When the episode started, epoch ms.
   */
  setClearedApproachEpisode(startedAtMs: number): void {
    this.recorder?.setClearedApproachEpisode(startedAtMs)
  }

  // Where the selected approach's fixes come from (the procedure selection store and the navdata cache), set once at start-up; none in tests.
  private approachFixesSource: ((flightId: number) => readonly ApproachFix[] | null) | null = null
  // Whether that approach was chosen by the pilot and not suggested; chosen when unset.
  private approachChosenSource: (flightId: number) => boolean = () => true

  /**
   * @param source The fixes of a flight's selected approach, or null when none is selected or its legs are not known. Read once a second while
   *   tracking: with fixes, the approach phase starts when one is passed, and BeyondATC's Cleared Approach box is not a signal (approach-step.ts).
   * @param chosen Whether the flight's approach was chosen by the pilot and not only suggested (a suggested one leaves the box a signal).
   */
  setApproachFixesSource(
    source: (flightId: number) => readonly ApproachFix[] | null,
    chosen: (flightId: number) => boolean = () => true
  ): void {
    this.approachFixesSource = source
    this.approachChosenSource = chosen
  }

  /** The recorder's "on a runway?" check, from the departure airport's cached runways, read
   *  when asked (the cache can fill after tracking starts). Null with nothing cached. Also its nearest-airport lookup, for the approach phase.
   *
   * @param flightId The flight, for its departure airport.
   */
  private attachRunwayCheck(flightId: number): void {
    this.recorder?.setNearestAirport(nearestVendoredRunway)
    this.recorder?.setApproachFixes(() => this.approachFixesSource?.(flightId) ?? null)
    this.recorder?.setApproachChosen(() => this.approachChosenSource(flightId))
    this.recorder?.setRunwayCheck((lat, lon) => {
      const depIcao = this.store.getFlight(flightId)?.depIcao
      return depIcao ? isOnRunway(this.store.listRunways(depIcao), lat, lon) : null
    })
  }

  /**
   * Starts tracking a flight. A different flight left active with no progress (no off-block, no track
   * points) is retired first; the same flight, or one with progress, is refused. Needs the sim
   * connected for the fuel at start.
   *
   * @param flightId The flight to track.
   */
  start(flightId: number): void {
    // Before anything is retired: starting a flight that is not there must change nothing.
    if (!this.store.getFlight(flightId)) throw new Error(`Flight ${flightId} not found`)
    if (this.recorder) {
      const stale = this.recorder.getFlightId()
      // A *different* flight is still 'active' in memory. With zero real progress (no track points, never off the ground) it is
      // almost certainly a stale artifact (a dispatch attempt abandoned mid-setup, or auto-start firing for a superseded plan),
      // so retire it instead of blocking the flight being started now. Left alone it stays status='active' forever and surfaces
      // as a confusing "resume?" prompt on the next restart (flight-replay-harness.md). Same flightId, or any flight with real
      // progress, still throws: never silently restart a duplicate call or abandon actual data.
      const staleFlight = this.store.getFlight(stale)
      const hasProgress = staleFlight?.actualOffUtc != null || this.store.listTrackPoints(stale).length > 0
      if (stale === flightId || hasProgress) throw new Error(`Already tracking flight ${stale}`)
      this.stop()
    }
    const telemetry = this.simConnectService.getLastTelemetry()
    if (!telemetry) throw new Error(t('errors.notConnectedToSim'))

    this.store.startFlight(flightId, telemetry.fuelTotalKg)
    this.recorder = new FlightRecorder(flightId)
    this.attachRunwayCheck(flightId)
    this.offRecorded = false
    this.landingSeq = 0
    this.touchdown = initialTouchdownState()
    this.fuelOutFinalized = false
    this.isFreeFlight = false
    this.arrivalSetAt = undefined
    this.pausedIntervals = []
    this.openPauseStartIso = undefined
    this.lastPersistedPoint = undefined
    this.resumeWindowDeadlineMs = undefined
    this.previousTelemetry = undefined
    this.lastTouchdownSeverity = undefined
    this.emit('started', flightId)
  }

  /**
   * Starts tracking a flight with no SimBrief plan and no prior Dispatch "Fly" press —
   * free-flight-tracking.md. The confirmed dialog fields have already resolved which fleet
   * aircraft this is (or created a new one) by the time this is called; this method's own
   * job is creating the flight row directly at 'active' and seeding phase detection from
   * whatever the aircraft is already doing (mid-air included), rather than the normal
   * planned -> active transition start() drives.
   *
   * Returns the new flight's id so the caller (the IPC handler) can hand it back to the
   * renderer, e.g. to switch Track's view onto it immediately.
   *
   * @param input The fleet aircraft (or the sim's registration and type), the airports and flight number.
   * @returns The new flight's id.
   */
  startFree(input: {
    /** Null when the pilot chose not to add this aircraft to the fleet — simRegistration/
     *  simIcaoType are then required instead. */
    aircraftId: number | null
    simRegistration?: string | null
    simIcaoType?: string | null
    depIcao: string
    arrIcao: string
    flightNumber: string | null
    /** The new flight's uuid, when a second computer chose it so a repeated request names the same flight. */
    uuid?: string
  }): number {
    if (this.recorder) {
      // Same stale-flight tolerance as start() above — a free flight is just as likely to
      // be started right after an abandoned dispatch attempt as a normal one is.
      const stale = this.recorder.getFlightId()
      const staleFlight = this.store.getFlight(stale)
      const hasProgress = staleFlight?.actualOffUtc != null || this.store.listTrackPoints(stale).length > 0
      if (hasProgress) throw new Error(`Already tracking flight ${stale}`)
      this.stop()
    }

    const telemetry = this.simConnectService.getLastTelemetry()
    if (!telemetry) throw new Error(t('errors.notConnectedToSim'))

    const flight = this.store.createFreeFlight({
      aircraftId: input.aircraftId,
      simRegistration: input.simRegistration,
      simIcaoType: input.simIcaoType,
      // Only kept for a flight with no linked aircraft yet — same convention as
      // simRegistration/simIcaoType above. Lets a later Logbook "Add to fleet" remember this
      // add-on retroactively (linkAircraftToFlight); redundant when aircraftId is already set
      // here, since rememberAircraftForTitle below already runs immediately in that case.
      simTitle: input.aircraftId == null ? telemetry.title : null,
      depIcao: input.depIcao,
      arrIcao: input.arrIcao,
      flightNumber: input.flightNumber,
      fuelOutKg: telemetry.fuelTotalKg,
      uuid: input.uuid
      // simVersion: left unset, same as every other flight-creation path today — nothing
      // in the app currently populates it (a field with no wired-up source yet).
    })
    // Remembered regardless of how this flight's aircraft was resolved (an automatic
    // atcId fleet match, an existing title memory, or a brand-new fleet tail) — "whatever
    // the user confirms is what gets written," so the next flight in the same add-on
    // skips straight to the memory lookup (free-flight-tracking.md's aircraft-resolution
    // order). Skipped when the pilot chose not to add a fleet aircraft at all — there's
    // nothing to remember this title as next time.
    if (input.aircraftId != null) this.store.rememberAircraftForTitle(telemetry.title, input.aircraftId)

    const seededPhase = seedPhaseFromTelemetry(
      telemetry,
      nearestVendoredRunway(telemetry.latitude, telemetry.longitude)
    )
    this.recorder = new FlightRecorder(flight.id, { phase: seededPhase, hasLanded: false, resumeSegment: 0 })
    this.attachRunwayCheck(flight.id)
    // A flight seeded straight into an airborne phase has already lifted off before
    // tracking began — the telemetry handler's own recordOff only fires on the 'climb'
    // transition edge, which a flight seeded past 'climb' (cruise/descent) will never touch
    // again. "Now" is the best available approximation of the real liftoff time, the same
    // spirit as the rest of this plan's position-at-a-moment approximations.
    this.offRecorded = seededPhase !== 'preflight' && seededPhase !== 'taxi'
    if (this.offRecorded) this.store.recordOff(flight.id)
    this.landingSeq = 0
    this.touchdown = initialTouchdownState()
    this.fuelOutFinalized = false
    this.isFreeFlight = true
    this.arrivalSetAt = undefined
    this.pausedIntervals = []
    this.openPauseStartIso = undefined
    this.lastPersistedPoint = undefined
    this.resumeWindowDeadlineMs = undefined
    this.previousTelemetry = undefined
    this.lastTouchdownSeverity = undefined
    this.emit('started', flight.id)
    return flight.id
  }

  /**
   * Picks phase detection back up for a flight left 'active' by a previous process — the
   * app quit or crashed before shutdown detection (or a manual finish()) ever ran, so the
   * flight's own DB row (OFP, route, everything Track's map needs) was never at risk, only
   * this in-memory recorder was lost with the old process. Called once at startup
   * (main/index.ts) if the resume/discard prompt's flight (getInProgressFlight — 'planned'
   * or 'active') turns out to be 'active'; a safe no-op for a merely 'planned' one (there
   * was never a recorder tracking it to begin with) or if nothing's in progress at all.
   * Starting phase comes from the flight's last persisted track_point rather than
   * 'preflight', so an aircraft that's actually mid-air doesn't get stuck waiting for an
   * on-ground transition that will never come (see FlightRecorder's own resume-parameter
   * doc comment).
   *
   * @param flightId The flight left active.
   */
  resume(flightId: number): void {
    const flight = this.store.getFlight(flightId)
    if (!flight || flight.status !== 'active') return

    const points = this.store.listTrackPoints(flightId)
    const lastPhase: FlightPhase = points.length ? points[points.length - 1].phase : 'preflight'
    // One more than whatever segment the flight was last recording in — 0 for a flight
    // resumed for the first time, incrementing further on a second/third resume in the
    // same flight (winglog-backend's docs/plans/done/resume-track-cleanup.md).
    const resumeSegment = points.length ? points[points.length - 1].resumeSegment + 1 : 0

    this.recorder = new FlightRecorder(flightId, {
      phase: lastPhase,
      hasLanded: flight.actualOnUtc != null,
      resumeSegment
    })
    this.attachRunwayCheck(flightId)
    this.offRecorded = flight.actualOffUtc != null
    // Continues the same seq sequence rather than restarting it — a resume mid-circuit
    // must not overwrite landing #1 with what should be landing #2.
    this.landingSeq = this.store.countLandings(flightId)
    this.touchdown = initialTouchdownState()
    // A flight first tracked in the air never gets an OFF time: a point in the air says as much that it left long ago.
    this.fuelOutFinalized = this.offRecorded || points.some((point) => !point.onGround)
    // No persisted "this was a free flight" flag exists on the row — inferred instead from
    // the one thing that's always true of a free flight and never true of a dispatched one
    // today: Dispatch's save action hard-requires an OFP (free-flight-tracking.md's own
    // "What's confirmed" #2), so a null ofpJson on an 'active' flight can only be a free
    // flight. Keeps arrival resolution working across an app restart mid-free-flight.
    this.isFreeFlight = flight.ofpJson == null
    // A landed flight's arrival may have been corrected before the restart, which memory doesn't keep: hold on to the stored one
    // while the aircraft is still where it was last recorded on the ground. That holds an uncorrected one too, which an
    // uninterrupted flight would resolve again at the end. Last recorded in the air, there may have been another landing since.
    const last = points.at(-1)
    const landed = flight.actualOnUtc != null && flight.arrIcao !== 'ZZZZ'
    this.arrivalSetAt = landed && last?.onGround ? positionOf(last) : undefined
    this.pausedIntervals = []
    this.openPauseStartIso = undefined
    // Seeded with the anchor (the last point before this boundary) rather than left
    // undefined, so the very first live sample recorded after resuming — the sim's spawn
    // point — gets compared against it: a resumeSegment change with no jump test needed
    // (the boundary itself), opening the window checkForLiveJump's Case A/B logic resolves
    // inside (resume-cleanup.ts).
    this.lastPersistedPoint = points.length ? points[points.length - 1] : undefined
    this.resumeWindowDeadlineMs = Date.now() + RESUME_CLEANUP_CONSTANTS.RESUME_WINDOW_MS
    this.previousTelemetry = undefined
    this.lastTouchdownSeverity = undefined
    this.emit('started', flightId)
  }

  /**
   * Sets the destination of the free flight being tracked (blank/null = "not set", stored as
   * ZZZZ like the start dialog does). Only a free flight — a dispatched flight's arrival is
   * its filed one. Entered on the ground after flying it is a correction, kept when the flight
   * finishes (resolveFreeFlightArrival). Otherwise it is deliberately a plan rather than a
   * promise: the touchdown still resolves the real arrival from position, so a diversion is
   * recorded truthfully whatever was entered here.
   *
   * @param icao The ICAO, or blank or null for none.
   * @throws With no free flight being tracked, or an invalid code.
   */
  setDestination(icao: string | null): void {
    if (!this.recorder) throw new Error(t('errors.noFlightBeingTracked'))
    if (!this.isFreeFlight) throw new Error(t('errors.plannedFlightDestinationFromPlan'))
    const normalized = icao?.trim().toUpperCase() || 'ZZZZ'
    if (!/^[A-Z0-9]{2,5}$/.test(normalized)) throw new Error(t('errors.notValidAirportCode'))
    this.store.setArrIcao(this.recorder.getFlightId(), normalized)
    // With no tick yet since a restart, the last recorded point says where the aircraft is. offRecorded covers a landing that
    // happened while WingLog was closed.
    const at = this.previousTelemetry ?? this.simConnectService.getLastTelemetry() ?? this.lastPersistedPoint
    const flown = this.landingSeq > 0 || this.offRecorded
    this.arrivalSetAt = flown && normalized !== 'ZZZZ' && at?.onGround ? positionOf(at) : undefined
  }

  /** Sets the departure of the free flight being tracked (blank/null = "not set", ZZZZ) —
   *  the start dialog leaves it optional, and the Weather dialog reads it.
   *
   * @param icao The ICAO, or blank or null for none.
   * @throws With no free flight being tracked, or an invalid code.
   */
  setDeparture(icao: string | null): void {
    if (!this.recorder) throw new Error(t('errors.noFlightBeingTracked'))
    if (!this.isFreeFlight) throw new Error(t('errors.plannedFlightDepartureFromPlan'))
    const normalized = icao?.trim().toUpperCase() || 'ZZZZ'
    if (!/^[A-Z0-9]{2,5}$/.test(normalized)) throw new Error(t('errors.notValidAirportCode'))
    this.store.setDepIcao(this.recorder.getFlightId(), normalized)
  }

  /** User cancelled tracking mid-flight, rather than reaching shutdown naturally. */
  stop(): void {
    if (!this.recorder) return
    const flightId = this.recorder.getFlightId()
    this.store.abandonFlight(flightId)
    this.recorder = undefined
    this.emit('stopped', flightId)
  }

  /**
   * User manually ends and saves the flight now, rather than waiting for the phase
   * machine to reach 'shutdown' on its own — a safety net for cases where automatic
   * shutdown detection doesn't fire (e.g. the aircraft is left running, or the user just
   * wants to log what's been flown so far). Mirrors the phase === 'shutdown' completion
   * path above, using whatever fuel figure the sim last reported.
   */
  finish(): void {
    if (!this.recorder) return
    const flightId = this.recorder.getFlightId()
    const telemetry = this.simConnectService.getLastTelemetry()
    this.resolveFreeFlightArrival(flightId, telemetry)
    this.store.completeFlight(flightId, telemetry?.fuelTotalKg ?? 0, this.closedPauseIntervals())
    this.snapshotGsxInvoices(flightId)
    this.runTrackCleanup(flightId)
    this.deriveFlownRoute(flightId)
    this.recorder = undefined
    this.emit('completed', flightId)
  }

  /**
   * Incremental half of resume-cleanup.ts's Phase 2: checked once per newly-persisted sample against just its immediate
   * predecessor (Rule 2 is a per-pair test, so this never needs the whole flight's history). A jump either resolves an open
   * resume window (Case A/B) or stands alone with none open (a payware aircraft's own save-state/reload, with no WingLog
   * resume near it). Either way `runTrackCleanup` below is the authoritative pass, cheap to run now since it is bounded to
   * one flight's points.
   *
   * @param saved The point just stored.
   */
  private checkForLiveJump(saved: TrackPoint): void {
    const previous = this.lastPersistedPoint
    this.lastPersistedPoint = saved
    if (this.resumeWindowDeadlineMs !== undefined && Date.now() > this.resumeWindowDeadlineMs) {
      // Case C: window timed out with nothing resolving it — real flying continuing on,
      // nothing more to do than the boundary Phase 1 already stamped.
      this.resumeWindowDeadlineMs = undefined
    }
    // No predecessor yet, or `saved` is itself a resume boundary (a fresh resumeSegment) —
    // neither is a pair Rule 2 evaluates; the boundary is exactly where a window opens
    // (already set up by resume() itself), not something to jump-test against.
    if (!previous || previous.resumeSegment !== saved.resumeSegment) return
    if (!isPhysicallyImpossibleJump(previous, saved)) return
    const result = this.runTrackCleanup(saved.flightId)
    this.resumeWindowDeadlineMs = undefined
    // A standalone jump (no resume window open) invents a new segment on the fly for
    // whatever tail already existed at the moment this ran — `saved` itself, since nothing
    // after it has been recorded yet. The recorder's own counter needs the same value, or
    // every point recorded from here on would keep stamping the now-stale original segment
    // instead of continuing the new one (FlightRecorder.bumpResumeSegment's own comment).
    const ownReassignment = result?.segmentReassignments.find((r) => r.id === saved.id)
    if (ownReassignment) this.recorder?.bumpResumeSegment(ownReassignment.resumeSegment)
  }

  /** Runs run-track-cleanup.ts's shared cleanup pass over this flight's full current
   *  history and persists whatever it finds — called both live (checkForLiveJump, right
   *  when a jump resolves something) and once more at completion as a backstop, matching
   *  the plan doc's own "when a resume window resolves … and once more at flight
   *  completion". The Logbook "Clean up track" button (main/index.ts) calls the same
   *  shared function directly for a flight with no active recorder at all — this method
   *  only adds the live-map-patching concern on top, which only matters while a flight is
   *  actively being tracked. A no-op write when nothing changed, and nothing is emitted in
   *  that case either — no already-drawn point needs correcting. Returns the raw result so
   *  a live caller can react to specifics (checkForLiveJump uses it to keep the recorder's
   *  own segment counter in step); undefined when nothing changed.
   *
   * @param flightId The flight.
   * @returns What changed, or undefined when nothing did.
   */
  private runTrackCleanup(flightId: number): TrackCleanupResult | undefined {
    const result = this.store.cleanUpTrack(flightId)
    if (!result) return undefined
    const changedIds = new Set([
      ...result.exclusions.map((e) => e.id),
      ...result.segmentReassignments.map((r) => r.id)
    ])
    const updated = this.store.listTrackPoints(flightId).filter((p) => changedIds.has(p.id))
    this.emit('pointsUpdated', updated)
    return result
  }

  /**
   * Best-effort GSX receipt snapshot at flight completion (docs/decisions.md,
   * gsx-invoices entry) — a no-op when the integration is disabled/unconfigured, which is
   * the default and the common case on non-Windows machines. Fire-and-forget: a missing
   * folder, a renamed one, or a malformed receipt file must never take down flight
   * completion, which has already succeeded by the time this runs. The Logbook detail
   * page's manual "rescan" action covers anything this misses (e.g. a receipt GSX writes
   * slightly after this fires).
   *
   * @param flightId The flight just completed.
   */
  private snapshotGsxInvoices(flightId: number): void {
    this.store.saveGsxInvoices(flightId)
  }

  /** Derives and stores the flight's flown-route polyline (route-simplify.ts) at completion, best-effort like the GSX snapshot
   *  above: it reads back this flight's already-persisted track_point rows, so a failure can't affect the flight record,
   *  which is already marked completed. Synchronous (no I/O, unlike the GSX scan), so no .catch: a thrown error here would be
   *  a real bug, not an expected "folder missing" case.
   *
   * @param flightId The flight just completed.
   */
  private deriveFlownRoute(flightId: number): void {
    // Called after runTrackCleanup above, so any junk this flight picked up is already
    // flagged — excluded here the same way the map filters it (winglog-backend's
    // docs/plans/done/resume-track-cleanup.md), so a crash-resume triangle or a mid-flight
    // teleport never gets baked into the synced flown-route polyline.
    const points = this.store.listTrackPoints(flightId).filter((p) => p.excludedReason == null)
    const flownRouteJson = deriveFlownRouteJson(points)
    if (flownRouteJson) this.store.setFlownRoute(flightId, flownRouteJson)
  }
}
