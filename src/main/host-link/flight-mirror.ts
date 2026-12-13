/**
 * The flight the sim PC is tracking, as a client sees it (winglog-backend's docs/plans/multi-device.md, Part 3). The host's flight has its
 * own database ids, which mean nothing here, so it is known by its uuid: once LAN sync has put the flight in this computer's database, its
 * local id stands for it. Until then nothing about it is shown, rather than something bound to the wrong flight.
 */

import type { ActiveTracking, FlightPhase, LanFlightSnapshot, TrackPoint } from '@shared/ipc'
import type { PlannedRoute } from '@shared/live'
import type { WingLogDb } from '../db/client'
import { getLiveFlightIdByUuid } from '../db/flight-repo'

/**
 * What a topic's mapper returns for a value that cannot be shown yet (its flight has not synced here). Not null: null is a real value
 * several topics carry (a finished GSX routine, a cleared taxi route), and holding it back left the twin showing the last real one.
 */
export const HELD_BACK: unique symbol = Symbol('held back')

/** The flight mirrored from the sim PC. */
export class FlightMirror {
  private snapshot: LanFlightSnapshot | null = null
  private phase: FlightPhase | null = null
  private points: () => TrackPoint[] = () => []
  /** The sim PC's route that could not be re-labelled yet because its flight has not synced here; tried again after each sync. */
  private heldRoute: PlannedRoute | null = null

  /** @param localFlightId The id of the flight with this uuid in this computer's database, or undefined when it has not synced yet. */
  constructor(private readonly localFlightId: (uuid: string) => number | undefined) {}

  /**
   * @param snapshot The flight the sim PC shows now (null when none).
   * @param points The track it has recorded so far, kept up to date by the link.
   */
  setFlight(snapshot: LanFlightSnapshot | null, points: () => TrackPoint[]): void {
    // The sim PC's word, not parsed: a message with no flight to read shows none.
    const shown = typeof snapshot?.flight === 'object' && snapshot.flight !== null ? snapshot : null
    // The phase is a point's, so it is the last flight's once another is shown.
    if (!shown?.flight.tracking || shown.flight.flightId !== this.snapshot?.flight.flightId) this.phase = null
    this.snapshot = shown
    this.points = points
  }

  /**
   * Remembers the newest point's phase. A shutdown ends the flight, so it stays until another flight is shown: finishing runs the track
   * cleanup, which sends older points again right after the shutdown point.
   *
   * @param phase The phase of a point of the flight shown.
   */
  private notePhase(phase: FlightPhase): void {
    if (this.phase !== 'shutdown') this.phase = phase
  }

  /** Forgets the flight (the link was closed or forgotten). */
  clear(): void {
    this.snapshot = null
    this.phase = null
    this.points = () => []
    this.heldRoute = null
  }

  /**
   * @param hostFlightId A flight id as the sim PC knows it.
   * @returns The id of the same flight in this computer's database, or null when it is not the flight shown or has not synced yet.
   */
  localIdOf(hostFlightId: number): number | null {
    const flight = this.snapshot?.flight
    // The snapshot is the sim PC's word and is not parsed: only a text uuid is looked up.
    if (!flight || flight.flightId !== hostFlightId || typeof flight.uuid !== 'string' || !flight.uuid)
      return null
    return this.localFlightId(flight.uuid) ?? null
  }

  /**
   * Re-labels a point the sim PC sent with this computer's id for its flight, and remembers the phase.
   *
   * @param point A point as the sim PC sent it.
   * @returns The point for this computer, or null when its flight is not known here yet.
   */
  mapPoint(point: TrackPoint): TrackPoint | null {
    // The sim PC's word, not parsed: anything that is not a point is dropped rather than thrown on inside the link's message handler.
    if (typeof point !== 'object' || point === null) return null
    const flightId = this.localIdOf(point.flightId)
    if (flightId === null) return null
    this.notePhase(point.phase)
    return { ...point, flightId }
  }

  /**
   * Re-labels a batch of points the sim PC sent (a cleanup retagging hundreds at once), finding this computer's id for each flight once.
   *
   * @param points Points as the sim PC sent them.
   * @returns The ones whose flight is known here, in order, each with this computer's flight id; the phase of the last is remembered.
   */
  mapPoints(points: TrackPoint[]): TrackPoint[] {
    if (!Array.isArray(points)) return []
    const known = new Map<number, number | null>()
    const mapped: TrackPoint[] = []
    for (const point of points) {
      if (typeof point !== 'object' || point === null) continue
      let flightId = known.get(point.flightId)
      if (flightId === undefined) {
        flightId = this.localIdOf(point.flightId)
        known.set(point.flightId, flightId)
      }
      if (flightId === null) continue
      this.notePhase(point.phase)
      mapped.push({ ...point, flightId })
    }
    return mapped
  }

  /**
   * Re-labels the planned route the sim PC sent with this computer's id for its flight, found by the uuid the route carries (the flight
   * it shows may be one that is planned and not tracked, so the tracked flight's snapshot is no help). A route that cannot be placed yet
   * is remembered, so `releaseHeldRoute` can place it once the flight's row has synced.
   *
   * @param route A route as the sim PC sent it.
   * @returns The route for this computer, or null when its flight has not synced here (or the sim PC did not say which flight it is).
   */
  mapRoute(route: PlannedRoute): PlannedRoute | null {
    // The uuid is the sim PC's word: only a text is looked up.
    const flightId = typeof route.flightUuid === 'string' ? this.localFlightId(route.flightUuid) : undefined
    this.heldRoute = flightId === undefined ? route : null
    return flightId === undefined ? null : { ...route, flightId }
  }

  /** @returns The route held back earlier, re-labelled, now that its flight may have synced; null when none is held or it still cannot be placed. */
  releaseHeldRoute(): PlannedRoute | null {
    const held = this.heldRoute
    return held ? this.mapRoute(held) : null
  }

  /** Forgets a route held back: the sim PC has cleared its route since. */
  clearHeldRoute(): void {
    this.heldRoute = null
  }

  /** @returns The uuid of the flight the sim PC is tracking, or null when it tracks none. A choice for that flight is named to it by this. */
  hostFlightUuid(): string | null {
    const flight = this.snapshot?.flight
    return flight?.tracking && typeof flight.uuid === 'string' && flight.uuid ? flight.uuid : null
  }

  /** @returns True while the sim PC is tracking a flight, whether or not that flight has synced to this computer yet. */
  hostTracking(): boolean {
    return Boolean(this.snapshot?.flight.tracking)
  }

  /** @returns The flight being tracked on the sim PC as this computer's own Track screen reads it, or null when none is or it has not synced yet. */
  active(): ActiveTracking | null {
    const flight = this.snapshot?.flight
    // A shutdown point ends the flight on the sim PC, and the flight message saying so follows up to 10 s later.
    if (!flight?.tracking || this.phase === 'shutdown') return null
    const flightId = this.localIdOf(flight.flightId)
    return flightId === null ? null : { flightId, phase: this.phase ?? 'preflight' }
  }

  /**
   * @param flightId A flight id on this computer.
   * @returns The points the sim PC has recorded of that flight so far, when it is the flight being tracked there; otherwise null (read the database).
   */
  livePoints(flightId: number): TrackPoint[] | null {
    const flight = this.snapshot?.flight
    if (!flight?.tracking || this.localIdOf(flight.flightId) !== flightId) return null
    // The id was found once, above: finding it again for every point scanned the flight table once per point (a few thousand times).
    const points = this.points()
      .filter((point) => point.flightId === flight.flightId)
      .map((point) => ({ ...point, flightId }))
    const last = points.at(-1)
    if (last) this.notePhase(last.phase)
    return points
  }
}

/**
 * @param db This computer's database.
 * @returns A mirror that finds this computer's id for a flight by uuid among its live flights: a flight deleted here is not the sim PC's
 *   flight for a point, the tracked flight or a route.
 */
export function flightMirrorFor(db: WingLogDb): FlightMirror {
  return new FlightMirror((uuid) => getLiveFlightIdByUuid(db, uuid))
}

/**
 * @param mirror The flight the sim PC is tracking, as this computer knows it.
 * @param topic A topic the sim PC published.
 * @param payload Its value.
 * @returns The value for this computer: a point or a planned route with this computer's flight id (while that flight has not synced here yet, a point is HELD_BACK and a route null). Other topics as they are, null included.
 */
export function mapFlightTopic(mirror: FlightMirror, topic: string, payload: unknown): unknown {
  // The sim PC's procedure choice is shown only while it flies a flight, which it owns the choice of; otherwise this computer's own store is the one writer.
  if (topic === 'procedureSelection' && !mirror.hostTracking()) return HELD_BACK
  if (topic === 'trackingPoint') return mirror.mapPoint(payload as TrackPoint) ?? HELD_BACK
  if (topic === 'trackingPointsUpdated') {
    const points = mirror.mapPoints(payload as TrackPoint[])
    return points.length > 0 ? points : HELD_BACK
  }
  // A null is the sim PC clearing the route: it is a value, and drops any route held back.
  // A route whose flight has not synced here is a null in the hub, not the route before it: that one is another flight's, and would be shown
  // beside this flight's ATC until the next sync. The route comes once the flight has (`releaseHeldRoute`).
  if (topic === 'plannedRoute' && payload !== null) return mirror.mapRoute(payload as PlannedRoute)
  if (topic === 'plannedRoute') mirror.clearHeldRoute()
  return payload
}
