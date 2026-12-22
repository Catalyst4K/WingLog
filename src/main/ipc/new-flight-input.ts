/**
 * The flight a window asks to plan, rebuilt from the fields it may set. The renderer is not a security boundary: whatever else it sends
 * (an id, a status, a deletion time) must not reach the row, which syncs to the other computer.
 */
import type { NewFlight } from '@shared/ipc'

const TEXT_FIELDS = [
  'flightNumber',
  'altnIcao',
  'routeString',
  'schedOutUtc',
  'schedInUtc',
  'ofpId',
  'ofpJson',
  'selectedDepartureRunway',
  'selectedSidIdent',
  'selectedSidTransition',
  'selectedStarIdent',
  'selectedStarTransition',
  'selectedApproachIdent',
  'selectedApproachTransition',
  'selectedArrivalIcao'
] as const

const NUMBER_FIELDS = ['cruiseAltM', 'fuelPlannedKg', 'pax', 'cargoKg', 'zfwKg', 'towKg', 'ldwKg'] as const

/**
 * @param input What arrived. A field of the wrong kind is left out.
 * @returns The flight to create.
 * @throws When there is no departure and arrival.
 */
export function newFlightFrom(input: NewFlight): NewFlight {
  const given: Partial<Record<keyof NewFlight, unknown>> = input
  if (typeof given.depIcao !== 'string' || typeof given.arrIcao !== 'string') {
    throw new Error('A flight needs a departure and an arrival')
  }
  // The aircraft's id is checked against the fleet by the caller.
  const fields: NewFlight = { aircraftId: input.aircraftId, depIcao: given.depIcao, arrIcao: given.arrIcao }
  const kept = fields as Partial<Record<keyof NewFlight, unknown>>
  for (const key of TEXT_FIELDS) {
    if (given[key] === null || typeof given[key] === 'string') kept[key] = given[key]
  }
  for (const key of NUMBER_FIELDS) {
    if (given[key] === null || Number.isFinite(given[key])) kept[key] = given[key]
  }
  if (typeof given.scheduledFlightUuid === 'string') fields.scheduledFlightUuid = given.scheduledFlightUuid
  return fields
}
