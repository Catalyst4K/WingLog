/**
 * Tracking and flight IPC: starting, stopping and finishing tracking, a free flight, the flight
 * left in progress by the last session, and creating, cancelling, deleting and linking flights.
 * The tracking channels are commands to the host's TrackingController (coding-standards.md §9);
 * its live output (points, phase) goes through LiveHub, not here. The flight channels change the
 * local database, stopping or arming tracking where the change affects it.
 */
import { getScheduledFlightByUuid } from '../db/scheduled-flight-repo'
import type { IpcMain } from 'electron'
import { isRetired } from '@shared/aircraft'
import { parseFreeFlightFields } from '@shared/free-flight-fields'
import type { FlightRelayPort } from '../host-link/flight-relay'
import { IpcChannels, type ActiveTracking, type Flight, type NewFlight, type SimTelemetry } from '@shared/ipc'
import { t } from '../i18n'
import type { WingLogDb } from '../db/client'
import { getLiveAircraftById } from '../db/aircraft-repo'
import {
  abandonAllPlanned,
  abandonFlight,
  createFlight,
  deleteFlight,
  getDeleteLocationImpact,
  getFlight,
  getInProgressFlight,
  getLiveFlight,
  linkAircraftToFlight
} from '../db/flight-repo'
import { getAircraftIdForTitle } from '../db/settings-repo'
import { getFreeFlightPrefill } from '../tracking/free-flight'
import { startFreeFlight } from './start-free-flight'
import { newFlightFrom } from './new-flight-input'
import type { AutoStartDetector } from '../tracking/AutoStartDetector'
import type { TrackingController } from '../tracking/TrackingController'

/** What the tracking and flight channels need. */
export interface TrackingHandlerDeps {
  db: WingLogDb
  trackingController: TrackingController
  autoStartDetector: Pick<AutoStartDetector, 'arm' | 'disarm'>
  /** Where the aircraft is now, for arming auto-start on a new flight. */
  getLastTelemetry: () => SimTelemetry | undefined
  /** Lets an e2e replay held until tracking starts (WINGLOG_E2E_REPLAY_HOLD) play. */
  releaseReplay: () => void
  /** Pushes a change to the cloud copy, when signed in. */
  scheduleBackgroundSync: () => void
  /** Called after a flight is planned, cancelled, deleted or linked to an aircraft: the flight a second screen shows may have changed. */
  onFlightsChanged?: () => void
  /** Works landing scores out again after a flight is linked to an aircraft; does nothing except on the sim PC. */
  rescoreLandings: () => void
  /** A client's answer for the flight being tracked on the sim PC, which it does not track itself: used when it has one. */
  mirroredActive?: () => ActiveTracking | null
  /** On a client, where Fly, Start, Finish, Stop and Cancel go: to the sim PC, which is where the sim is. Left out on a host. */
  relay?: FlightRelayPort
}

/**
 * Registers the tracking channels, including the prompt for the flight the last session left in
 * progress.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The database, tracking, auto-start, the replay hold and the background sync.
 */
export function registerTrackingHandlers(ipcMain: IpcMain, deps: TrackingHandlerDeps): void {
  const { db, trackingController, autoStartDetector, releaseReplay, scheduleBackgroundSync } = deps

  ipcMain.handle(IpcChannels.trackingStart, (_event, flightId: number) => {
    if (deps.relay) return deps.relay.start(flightId)
    autoStartDetector.disarm()
    trackingController.start(flightId)
    releaseReplay()
    return undefined
  })
  ipcMain.handle(IpcChannels.trackingStartFree, (_event, input: unknown) => {
    // Every field is checked here, not trusted from the renderer; on a client the same checks run again on the sim PC.
    const fields = parseFreeFlightFields(input)
    const aircraftId = (input as { aircraftId?: unknown } | null)?.aircraftId ?? null
    if (!fields || (aircraftId !== null && !Number.isInteger(aircraftId)))
      throw new Error(t('errors.invalidFreeFlight'))
    // A client's sim is on the other computer: the sim PC starts the flight, and the answer is its id here (null while it has not arrived).
    if (deps.relay) return deps.relay.startFree({ aircraftId: aircraftId as number | null, fields })
    return startFreeFlight(deps, { aircraftId: aircraftId as number | null, fields })
  })
  ipcMain.handle(
    IpcChannels.trackingGetFreeFlightPrefill,
    (
      _event,
      input: { atcId: string; atcModel: string; title: string; latitude: number; longitude: number }
    ) => getFreeFlightPrefill((title) => getAircraftIdForTitle(db, title), input)
  )
  ipcMain.handle(
    IpcChannels.trackingStop,
    () => deps.relay?.stop(deps.mirroredActive?.()?.flightId) ?? trackingController.stop()
  )
  ipcMain.handle(
    IpcChannels.trackingFinish,
    () => deps.relay?.finish(deps.mirroredActive?.()?.flightId) ?? trackingController.finish()
  )
  ipcMain.handle(
    IpcChannels.trackingGetActive,
    () => deps.mirroredActive?.() ?? trackingController.getActive() ?? null
  )
  ipcMain.handle(IpcChannels.trackingSetDestination, (_event, icao: unknown) => {
    if (icao !== null && typeof icao !== 'string') throw new Error(t('errors.invalidDestination'))
    if (deps.relay) return deps.relay.setDestination(flightTrackedOnSimPc(deps), icao)
    trackingController.setDestination(icao)
    // The procedure store looks at the flight's row again: the arrival airport it suggests an approach for has changed.
    deps.onFlightsChanged?.()
    return undefined
  })
  ipcMain.handle(IpcChannels.trackingSetDeparture, (_event, icao: unknown) => {
    if (icao !== null && typeof icao !== 'string') throw new Error(t('errors.invalidDeparture'))
    if (deps.relay) return deps.relay.setDeparture(flightTrackedOnSimPc(deps), icao)
    trackingController.setDeparture(icao)
    deps.onFlightsChanged?.()
    return undefined
  })

  // The one flight left "in progress" (planned or already active) when the previous
  // process quit or crashed — its DB row (OFP, route, everything Dispatch/Track need)
  // was never at risk, only TrackingController's in-memory phase-detection state, which
  // only exists at all once a flight reaches 'active'. Left as a choice for the user
  // (not auto-resumed/auto-continued) rather than assumed, since only the user can
  // judge whether it's still relevant — captured once here, at startup, and cleared the
  // moment the renderer answers the prompt this drives. trackingController.resume()
  // itself already no-ops for a merely-'planned' flight (nothing was ever tracking it),
  // so "resume" is safe to call unconditionally regardless of which status this is.
  //
  // A client has no orphan: tracking belongs to the sim PC, and the flight left in progress
  // in a client's database is usually the one the sim PC is flying right now, synced in. A
  // discard here would sync back and delete it there, so a client is never offered the prompt.
  let orphanedFlight = deps.relay ? undefined : getInProgressFlight(db)
  ipcMain.handle(IpcChannels.trackingGetOrphanedFlight, () => orphanedFlight ?? null)
  ipcMain.handle(IpcChannels.trackingResumeOrphaned, (_event, flightId: number) => {
    if (orphanedFlight?.id !== flightId) return
    trackingController.resume(flightId)
    orphanedFlight = undefined
  })
  ipcMain.handle(IpcChannels.trackingDiscardOrphaned, (_event, flightId: number) => {
    if (orphanedFlight?.id !== flightId) return
    abandonFlight(db, flightId)
    orphanedFlight = undefined
    scheduleBackgroundSync()
  })
}

/**
 * @param deps What the tracking channels need.
 * @returns This computer's id for the flight the sim PC is tracking, which a client names to the sim PC by uuid.
 * @throws When the sim PC is tracking nothing this computer knows yet.
 */
function flightTrackedOnSimPc(deps: Pick<TrackingHandlerDeps, 'mirroredActive'>): number {
  const active = deps.mirroredActive?.()
  if (!active) throw new Error(t('errors.noFlightBeingTracked'))
  return active.flightId
}

/**
 * Fly on a client: the flight is planned here and flown on the sim PC, which abandons its own other planned flights when it takes this one and
 * syncs that back. So this computer abandons none of its others itself: if the sim PC cannot take the flight (it refuses it, or cannot be reached),
 * the planned list here is as it was, and the new row is deleted (a delete syncs like any other change, so the sim PC, if it ever had the row, gets
 * it as deleted). Pre-release clean-up, step 5.
 *
 * @param deps What the flight channels need.
 * @param relay Sends the flight to the sim PC.
 * @param input The flight to plan.
 * @returns The flight, once the sim PC has it.
 * @throws What the sim PC's refusal, or the link's failure, said, after the new flight is taken away again.
 */
async function planOnClientAndFly(
  deps: TrackingHandlerDeps,
  relay: FlightRelayPort,
  input: NewFlight
): Promise<Flight> {
  const {
    db,
    trackingController,
    autoStartDetector,
    getLastTelemetry,
    scheduleBackgroundSync,
    onFlightsChanged
  } = deps
  trackingController.stop()
  const flight = createFlight(db, newFlightFrom(input))
  try {
    await relay.fly(flight.id)
  } catch (error) {
    abandonFlight(db, flight.id)
    scheduleBackgroundSync()
    onFlightsChanged?.()
    throw error
  }
  autoStartDetector.arm(flight.id, getLastTelemetry(), flight.depIcao)
  scheduleBackgroundSync()
  onFlightsChanged?.()
  return flight
}

/**
 * Registers the flight channels: create, cancel, delete, and link an aircraft.
 *
 * @param ipcMain Electron's IPC.
 * @param deps The database, tracking, auto-start, the current telemetry and the background sync.
 */
export function registerFlightHandlers(ipcMain: IpcMain, deps: TrackingHandlerDeps): void {
  const {
    db,
    trackingController,
    autoStartDetector,
    getLastTelemetry,
    scheduleBackgroundSync,
    onFlightsChanged
  } = deps

  // Only one flight is ever meant to be "in progress" (planned or active) at once —
  // pressing "Fly" on a new plan replaces whatever was already planned or being tracked,
  // rather than letting flights pile up alongside each other.
  ipcMain.handle(IpcChannels.flightCreate, (_event, input: NewFlight) => {
    const plannedAircraft = getLiveAircraftById(db, input.aircraftId)
    if (!plannedAircraft || isRetired(plannedAircraft)) {
      throw new Error(t('errors.aircraftNotFoundOrRetired', { id: input.aircraftId }))
    }
    if (input.scheduledFlightUuid !== undefined) {
      const scheduled =
        typeof input.scheduledFlightUuid === 'string'
          ? getScheduledFlightByUuid(db, input.scheduledFlightUuid)
          : undefined
      if (
        !scheduled ||
        scheduled.state !== 'fly-now' ||
        scheduled.aircraftId !== input.aircraftId ||
        scheduled.depIcao !== input.depIcao ||
        scheduled.arrIcao !== input.arrIcao
      ) {
        throw new Error('This scheduled flight is no longer available for this plan')
      }
    }
    const { relay } = deps
    if (relay) return planOnClientAndFly(deps, relay, input)
    trackingController.stop()
    abandonAllPlanned(db)
    const flight = createFlight(db, newFlightFrom(input))
    autoStartDetector.arm(flight.id, getLastTelemetry(), flight.depIcao)
    scheduleBackgroundSync()
    onFlightsChanged?.()
    return flight
  })
  ipcMain.handle(IpcChannels.flightCancel, (_event, id: number) => {
    // Only a flight that is still planned, checked when the pilot confirms: the dialog can be open while auto-start makes it active, and
    // deleting an active flight deletes its track for good and syncs everywhere (audit M9). The sim PC checks its own copy for a client.
    if (
      !deps.relay &&
      (!Number.isSafeInteger(id) || id <= 0 || getLiveFlight(db, id)?.status !== 'planned')
    ) {
      throw new Error(t('errors.flightNoLongerPlanned'))
    }
    const cancelHere = (): void => {
      abandonFlight(db, id)
      autoStartDetector.disarm()
      scheduleBackgroundSync()
      onFlightsChanged?.()
    }
    // On a client the sim PC is asked first, and this copy is deleted only once it has accepted: a flight that is already being flown there
    // is refused (with the reason, which reaches the screen) and nothing is lost here either (audit M9).
    return deps.relay ? deps.relay.cancel(id).then(cancelHere) : cancelHere()
  })
  ipcMain.handle(IpcChannels.flightDeleteLocationImpact, (_event, id: number) => {
    return getDeleteLocationImpact(db, id) ?? null
  })
  ipcMain.handle(IpcChannels.flightDelete, (_event, id: number, revertLocation?: boolean) => {
    // Refuse to delete the flight currently being tracked out from under
    // TrackingController — stop() (same path flightCancel uses) first if it's the one.
    if (trackingController.getActive()?.flightId === id) trackingController.stop()
    // A client never tracks a flight itself, so it cannot tell which one the sim PC is flying: only a finished or abandoned one is deleted
    // here. A planned one is cancelled instead, which asks the sim PC first (audit M9).
    if (deps.relay) {
      const status = getFlight(db, id)?.status
      if (status === 'active' || status === 'planned') throw new Error(t('errors.flightInProgressElsewhere'))
    }
    deleteFlight(db, id, revertLocation === true)
    scheduleBackgroundSync()
    onFlightsChanged?.()
  })
  ipcMain.handle(IpcChannels.flightLinkAircraft, (_event, flightId: number, aircraftId: number) => {
    const existingFlight = getFlight(db, flightId)
    if (!existingFlight) throw new Error(`Flight ${flightId} not found`)
    if (existingFlight.aircraftId != null) {
      throw new Error(t('errors.flightAlreadyHasLinkedAircraft', { flightId }))
    }
    const aircraftRow = getLiveAircraftById(db, aircraftId)
    if (!aircraftRow || isRetired(aircraftRow)) {
      throw new Error(t('errors.aircraftNotFoundOrRetired', { id: aircraftId }))
    }
    const updated = linkAircraftToFlight(db, flightId, aircraftId)
    deps.rescoreLandings()
    scheduleBackgroundSync()
    return updated
  })
}
