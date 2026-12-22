/**
 * The host's side of a twin's flight commands (winglog-backend's docs/plans/multi-device.md, Part 3): plan a flight on the other
 * computer, then fly, start, finish or cancel it here, where the sim is. They are lookups, not commands, so the twin gets an answer
 * (or a refusal it can show), and they are twin-only: a phone cannot ask them. A flight is named by its uuid, which is the same on both
 * computers once LAN sync has carried it across.
 */

import type { WingLogDb } from '../db/client'
import { isRetired } from '@shared/aircraft'
import { parseFreeFlightFields, type FreeFlightFields } from '@shared/free-flight-fields'
import type { SimTelemetry } from '@shared/ipc'
import { getAircraftIdByUuid, getLiveAircraftById } from '../db/aircraft-repo'
import {
  abandonFlight,
  getFlightIdByUuid,
  getFlightUuidById,
  getLiveFlight,
  getLiveFlightIdByUuid,
  listFlightSummaries
} from '../db/flight-repo'
import { LookupRefusal } from '@shared/lan-refusal'
import type { AutoStartDetector } from '../tracking/AutoStartDetector'
import { startFreeFlight } from '../ipc/start-free-flight'
import type { TrackingController } from '../tracking/TrackingController'

/** A second computer's request for a free flight. The flight's uuid is its own choice, so a request sent twice names one flight. */
export interface FreeFlightRequest {
  flightUuid: string
  /** The fleet aircraft, by its uuid; null for the sim's own aircraft, whose registration and type are in `fields`. */
  aircraftUuid: string | null
  fields: FreeFlightFields
}

/** What a twin may make the sim PC do with a flight. Each throws when it must refuse. */
export interface FlightControl {
  /** Replaces what was in progress with this planned flight and waits for the pilot to start (auto-start armed), as Fly does here. */
  fly(uuid: string): void
  /** Starts tracking a planned flight now. */
  start(uuid: string): void
  /** Finishes and saves the flight being tracked; with a uuid, only when that is the flight. */
  finish(uuid?: string): void
  /** Stops tracking the flight in progress without saving it; with a uuid, only when that is the flight. */
  stop(uuid?: string): void
  /** Cancels a planned flight: it is abandoned and auto-start is disarmed. Refuses a flight that is not planned, as fly and start do. */
  cancel(uuid: string): void
  /**
   * Starts a free flight here, in the sim's aircraft as it is. A request sent again (the answer was lost) is answered as done. Refuses while
   * any flight is tracked or planned, so a twin can never take another flight's place.
   *
   * @returns The new flight's uuid.
   */
  startFree(request: FreeFlightRequest): string
  /** Sets the destination of the free flight being tracked, when it is the flight with this uuid. A blank or null code means not set. */
  setDestination(uuid: string, icao: string | null): void
  /** Sets the departure of the free flight being tracked, when it is the flight with this uuid. A blank or null code means not set. */
  setDeparture(uuid: string, icao: string | null): void
}

/** Longest uuid taken from a twin. */
/** The longest uuid a twin may name, here and in the client's relay. */
export const MAX_UUID_CHARS = 64

/** Longest airport code taken from a twin, before the tracking controller checks it (an ICAO code is 4 characters; the controller takes 2 to 5). */
const MAX_ICAO_CHARS = 8

/**
 * @param value A flight's uuid from a twin.
 * @returns The uuid.
 * @throws When it is not a short text.
 */
function uuidArg(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_UUID_CHARS) {
    throw new LookupRefusal('invalid', 'Invalid flight')
  }
  return value
}

/**
 * @param value An airport code from a twin.
 * @returns The code as sent, or null for none.
 * @throws When it is neither null nor a short text.
 */
function icaoArg(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || value.length > MAX_ICAO_CHARS)
    throw new LookupRefusal('invalid', 'Invalid airport')
  return value
}

/** What the control needs. */
interface FlightControlDeps {
  db: WingLogDb
  trackingController: Pick<
    TrackingController,
    'start' | 'stop' | 'finish' | 'getActive' | 'setDestination' | 'setDeparture' | 'startFree'
  >
  autoStartDetector: Pick<AutoStartDetector, 'arm' | 'disarm'>
  getLastTelemetry: () => SimTelemetry | undefined
  /** Whether the sim is connected now: the last telemetry outlives a sim that has quit. */
  isSimConnected: () => boolean
  releaseReplay: () => void
  onFlightsChanged?: () => void
  /** Called after a flight row is written here, so the twins and the cloud hear of it (`scheduleBackgroundSync`). */
  scheduleBackgroundSync?: () => void
}

/**
 * Refuses a free flight while this computer is busy with another flight, or its sim is not connected now.
 *
 * @param deps What the control needs.
 * @param tracking Whether a flight is tracked here.
 * @throws The refusal that says why.
 */
function refuseUnlessReady(deps: FlightControlDeps, tracking: boolean): void {
  if (tracking) throw new LookupRefusal('other-flight-tracking', 'Another flight is being tracked')
  if (listFlightSummaries(deps.db).some((other) => other.status === 'planned')) {
    throw new LookupRefusal('flight-planned', 'A flight is planned here')
  }
  if (!deps.isSimConnected() || !deps.getLastTelemetry()) {
    throw new LookupRefusal('sim-not-connected', 'The sim is not connected')
  }
}

/**
 * Starts a free flight a second computer asked for, after the checks only this computer can make.
 *
 * @param deps What the control needs.
 * @param request The request, already checked for shape.
 * @returns The new flight's uuid (the request's own).
 * @throws A refusal when a flight is tracked or planned, the sim is not connected, or the aircraft is not usable.
 */
function acceptFreeFlight(deps: FlightControlDeps, request: FreeFlightRequest): string {
  const { db, trackingController, autoStartDetector } = deps
  const active = trackingController.getActive()
  // The same request again, the first answer having been lost: that flight is the one tracked now, so the answer is "done".
  if (active && getFlightUuidById(db, active.flightId) === request.flightUuid) return request.flightUuid
  // A uuid this computer already holds for any other flight is not a new flight.
  if (getFlightIdByUuid(db, request.flightUuid) !== undefined) {
    throw new LookupRefusal('invalid', 'That flight already exists')
  }
  refuseUnlessReady(deps, active !== undefined)
  let aircraftId: number | null = null
  if (request.aircraftUuid !== null) {
    const id = getAircraftIdByUuid(db, request.aircraftUuid)
    const aircraft = id === undefined ? undefined : getLiveAircraftById(db, id)
    if (id === undefined || !aircraft || isRetired(aircraft)) {
      throw new LookupRefusal('no-aircraft', 'That aircraft is not in the fleet here, or is retired')
    }
    aircraftId = id
  } else if (!request.fields.simRegistration || !request.fields.simIcaoType) {
    throw new LookupRefusal('invalid', 'The sim aircraft needs a registration and a type')
  }
  startFreeFlight(
    { db, trackingController, autoStartDetector, releaseReplay: deps.releaseReplay },
    { aircraftId, fields: request.fields, uuid: request.flightUuid }
  )
  deps.scheduleBackgroundSync?.()
  return request.flightUuid
}

/**
 * The control over this computer's tracking.
 *
 * @param deps The database, tracking, auto-start, where the aircraft is now (for arming), the replay hold and the flight a second screen shows.
 * @param deps.db The database.
 * @param deps.trackingController Tracking.
 * @param deps.autoStartDetector Auto-start.
 * @param deps.getLastTelemetry Where the aircraft is now.
 * @param deps.releaseReplay Lets an e2e replay held until tracking starts play.
 * @param deps.onFlightsChanged Called after a flight is planned or cancelled: what a second screen shows may have changed.
 * @param deps.scheduleBackgroundSync Called after a flight is abandoned, so a twin and the cloud are told.
 * @returns The control.
 */
export function flightControl(deps: FlightControlDeps): FlightControl {
  const { db, trackingController, autoStartDetector } = deps
  /**
   * @param uuid A flight's uuid.
   * @returns The planned flight with it.
   * @throws When it has not reached this computer, or is not planned.
   */
  function plannedFlight(uuid: string): { id: number; depIcao: string } {
    const id = getFlightIdByUuid(db, uuid)
    if (id === undefined)
      throw new LookupRefusal('no-flight', 'Unknown flight: it has not reached this computer yet')
    // A flight this computer has but deleted (cancelled here) did not fail to arrive: it was cancelled.
    const flight = getLiveFlight(db, id)
    if (!flight) throw new LookupRefusal('not-planned', 'The flight was cancelled')
    if (flight.status !== 'planned') throw new LookupRefusal('not-planned', 'The flight is not planned')
    return { id: flight.id, depIcao: flight.depIcao }
  }
  /**
   * @param uuid A flight's uuid.
   * @throws When it is not the flight being tracked: the airports are the tracked flight's, and a twin a moment behind must not set another's.
   */
  function requireTracked(uuid: string): void {
    const flightId = trackingController.getActive()?.flightId
    if (flightId === undefined || getFlightUuidById(db, flightId) !== uuid) {
      throw new LookupRefusal('not-tracked', 'The flight is not the one being tracked')
    }
  }
  /**
   * A Finish or Stop the Mac sent again after a lost answer must not end a flight that has started since.
   *
   * @param uuid The flight the twin meant; none from a twin that does not know it.
   * @throws When another flight is the one being tracked.
   */
  function refuseAnother(uuid: string | undefined): void {
    if (uuid !== undefined && trackingController.getActive() && !isTracked(uuid)) {
      throw new LookupRefusal('not-tracked', 'The flight is not the one being tracked')
    }
  }
  /**
   * @param uuid A flight's uuid.
   * @returns True when it is the flight being tracked now.
   */
  function isTracked(uuid: string): boolean {
    const id = getLiveFlightIdByUuid(db, uuid)
    return id !== undefined && trackingController.getActive()?.flightId === id
  }
  return {
    fly(uuid) {
      // A Fly the Mac sent again because the first answer was lost, after auto-start already began tracking it: done, not refused.
      if (isTracked(uuid)) return
      const flight = plannedFlight(uuid)
      trackingController.stop()
      // Only one flight is in progress at once: this one replaces whatever else was planned.
      for (const other of listFlightSummaries(db)) {
        if (other.status === 'planned' && other.id !== flight.id) abandonFlight(db, other.id)
      }
      deps.scheduleBackgroundSync?.()
      autoStartDetector.arm(flight.id, deps.getLastTelemetry(), flight.depIcao)
      deps.onFlightsChanged?.()
    },
    start(uuid) {
      // A Start the Mac sent again because the first answer was lost: that flight is the one tracked now, so the answer is "done", not "not planned".
      if (isTracked(uuid)) return
      const flight = plannedFlight(uuid)
      autoStartDetector.disarm()
      try {
        trackingController.start(flight.id)
      } catch (error) {
        // TrackingController.start retires a stale flight with no progress itself, as the sim PC's own Start does, and throws "Already tracking"
        // only for one with progress: that is a refusal, not a failure, since asking again changes nothing until that flight ends.
        if (error instanceof Error && error.message.startsWith('Already tracking')) {
          throw new LookupRefusal('other-flight-tracking', error.message)
        }
        throw error
      }
      deps.releaseReplay()
    },
    startFree: (request) => acceptFreeFlight(deps, request),
    finish(uuid) {
      refuseAnother(uuid)
      trackingController.finish()
    },
    stop(uuid) {
      refuseAnother(uuid)
      trackingController.stop()
    },
    setDestination(uuid, icao) {
      requireTracked(uuid)
      trackingController.setDestination(icao)
    },
    setDeparture(uuid, icao) {
      requireTracked(uuid)
      trackingController.setDeparture(icao)
    },
    cancel(uuid) {
      // A Cancel the Mac sent again because the first answer was lost: the flight is already deleted here, which is what was asked.
      const id = getFlightIdByUuid(db, uuid)
      if (id !== undefined && getLiveFlight(db, id) === undefined) return
      // Never the flight being tracked, whatever its status says: a wrong clock elsewhere must not get it deleted from under the tracking.
      if (isTracked(uuid)) throw new LookupRefusal('not-planned', 'The flight is being tracked')
      // Only a planned flight: abandoning deletes a flight's track points for good and the deletion syncs to every computer (audit M9).
      abandonFlight(db, plannedFlight(uuid).id)
      deps.scheduleBackgroundSync?.()
      autoStartDetector.disarm()
      deps.onFlightsChanged?.()
    }
  }
}

/**
 * @param value A free-flight request from a twin.
 * @returns The request, checked.
 * @throws When any part of it is not what it should be.
 */
function freeFlightRequestArg(value: unknown): FreeFlightRequest {
  if (typeof value !== 'object' || value === null) throw new LookupRefusal('invalid', 'Invalid free flight')
  const input = value as Record<string, unknown>
  const fields = parseFreeFlightFields(input)
  if (!fields) throw new LookupRefusal('invalid', 'Invalid free flight')
  return {
    flightUuid: uuidArg(input.flightUuid),
    aircraftUuid: input.aircraftUuid === null ? null : uuidArg(input.aircraftUuid),
    fields
  }
}

/**
 * @param control What a twin may make this computer do with a flight.
 * @param onChanged Called after a command ran, so the window on this computer reads the flights again (it did not make the change).
 * @returns The lookups a twin may ask: `flight.fly`, `flight.start`, `flight.finish`, `flight.stop`, `flight.cancel`, and `flight.setDestination` and `flight.setDeparture` (flight data, not settings).
 */
export function twinFlightQueries(
  control: FlightControl,
  onChanged: () => void = () => {}
): Record<string, (...args: unknown[]) => unknown> {
  const then = (run: () => void): void => {
    run()
    onChanged()
  }
  return {
    'flight.fly': (uuid) => then(() => control.fly(uuidArg(uuid))),
    'flight.start': (uuid) => then(() => control.start(uuidArg(uuid))),
    'flight.finish': (uuid) =>
      then(() => control.finish(uuid === undefined || uuid === null ? undefined : uuidArg(uuid))),
    'flight.stop': (uuid) =>
      then(() => control.stop(uuid === undefined || uuid === null ? undefined : uuidArg(uuid))),
    'flight.cancel': (uuid) => then(() => control.cancel(uuidArg(uuid))),
    'flight.startFree': (request) => {
      const uuid = control.startFree(freeFlightRequestArg(request))
      onChanged()
      return uuid
    },
    'flight.setDestination': (uuid, icao) => then(() => control.setDestination(uuidArg(uuid), icaoArg(icao))),
    'flight.setDeparture': (uuid, icao) => then(() => control.setDeparture(uuidArg(uuid), icaoArg(icao)))
  }
}
