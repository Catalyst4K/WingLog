/**
 * Starting a free flight, the one way (docs glass-map-pages.md, step 1b): the sim PC's own window and a second computer's request both come
 * here, so the two can't drift apart. The caller has already checked the fields (`parseFreeFlightFields`); this checks the aircraft, then
 * starts tracking.
 */
import { isRetired } from '@shared/aircraft'
import type { FreeFlightFields } from '@shared/free-flight-fields'
import type { WingLogDb } from '../db/client'
import { getLiveAircraftById } from '../db/aircraft-repo'
import { t } from '../i18n'
import type { AutoStartDetector } from '../tracking/AutoStartDetector'
import type { TrackingController } from '../tracking/TrackingController'

/** What starting a free flight needs. */
export interface StartFreeFlightDeps {
  db: WingLogDb
  trackingController: Pick<TrackingController, 'startFree'>
  autoStartDetector: Pick<AutoStartDetector, 'disarm'>
  /** Lets an e2e replay held until tracking starts play. */
  releaseReplay: () => void
}

/**
 * Checks a free flight's aircraft: a fleet aircraft that isn't retired, or else the sim's own registration and type, both given.
 *
 * @param db The database.
 * @param aircraftId The fleet aircraft, or null for the sim's own.
 * @param fields The checked fields.
 * @returns The sim registration and type to store, both null for a fleet aircraft.
 * @throws When the fleet aircraft is missing, deleted or retired, or the sim's registration or type is blank.
 */
function freeFlightAircraft(
  db: WingLogDb,
  aircraftId: number | null,
  fields: FreeFlightFields
): { simRegistration: string | null; simIcaoType: string | null } {
  if (aircraftId !== null) {
    const aircraft = getLiveAircraftById(db, aircraftId)
    if (!aircraft || isRetired(aircraft))
      throw new Error(t('errors.aircraftNotFoundOrRetired', { id: aircraftId }))
    return { simRegistration: null, simIcaoType: null }
  }
  if (!fields.simRegistration || !fields.simIcaoType) throw new Error(t('errors.registrationAndTypeRequired'))
  return { simRegistration: fields.simRegistration, simIcaoType: fields.simIcaoType }
}

/**
 * Starts tracking a free flight.
 *
 * @param deps The database, tracking, auto-start and the replay hold.
 * @param input The fleet aircraft (or null for the sim's own), the checked fields, and a uuid to give the new flight (a second
 *   computer chooses it, so a request sent twice names the same flight).
 * @returns The new flight's id.
 * @throws When the aircraft is not usable, or the tracking controller refuses.
 */
export function startFreeFlight(
  deps: StartFreeFlightDeps,
  input: { aircraftId: number | null; fields: FreeFlightFields; uuid?: string }
): number {
  const { simRegistration, simIcaoType } = freeFlightAircraft(deps.db, input.aircraftId, input.fields)
  deps.autoStartDetector.disarm()
  const flightId = deps.trackingController.startFree({
    aircraftId: input.aircraftId,
    simRegistration,
    simIcaoType,
    depIcao: input.fields.depIcao,
    arrIcao: input.fields.arrIcao,
    flightNumber: input.fields.flightNumber,
    uuid: input.uuid
  })
  deps.releaseReplay()
  return flightId
}
