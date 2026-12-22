/** Local read and edit actions for scheduled flights. */
import type { IpcMain } from 'electron'
import { IpcChannels, type NewScheduledFlight, type ScheduledFlight } from '@shared/ipc'
import { isRetired } from '@shared/aircraft'
import { getAirportCoords } from '../airports/airport-search'
import { getLiveAircraftById } from '../db/aircraft-repo'
import type { WingLogDb } from '../db/client'
import {
  createScheduledFlight,
  deleteScheduledFlight,
  getScheduledFlightById,
  listScheduledFlights,
  updateScheduledFlight
} from '../db/scheduled-flight-repo'
import { t } from '../i18n'

function readId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error('Invalid schedule ID')
  }
  return value
}

function readAirport(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z0-9]{4}$/.test(value) || !getAirportCoords(value)) {
    throw new Error(t('errors.notValidAirportCode'))
  }
  return value
}

function readTime(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) {
    throw new Error('Enter a UTC date and time')
  }
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new Error('Enter a valid UTC date and time')
  }
  return value
}

function readFlightNumber(value: unknown): string | null {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || !/^\d{1,4}[A-Z]?$/.test(value)) {
    throw new Error(t('errors.flightNumberFormat'))
  }
  return value
}

/**
 * Registers the Schedule channels.
 * @param ipc Main process IPC.
 * @param db The local database.
 * @param changed Schedules a sync after a write.
 */
export function registerScheduleHandlers(ipc: IpcMain, db: WingLogDb, changed: () => void): void {
  function editable(rawId: unknown, states: ScheduledFlight['state'][] = ['fly-now']): number {
    const id = readId(rawId)
    const state = getScheduledFlightById(db, id)?.state
    if (!state || !states.includes(state)) throw new Error(t('errors.scheduleGone'))
    return id
  }

  ipc.handle(IpcChannels.scheduleList, () => listScheduledFlights(db))
  ipc.handle(IpcChannels.scheduleSave, (_, input: NewScheduledFlight, rawId: unknown) => {
    const aircraftId = readId(input?.aircraftId)
    const plane = getLiveAircraftById(db, aircraftId)
    if (!plane || isRetired(plane)) throw new Error('Choose an active aircraft')
    const fields = {
      aircraftId,
      depIcao: readAirport(input.depIcao),
      arrIcao: readAirport(input.arrIcao),
      scheduledOutUtc: readTime(input.scheduledOutUtc),
      flightNumber: readFlightNumber(input.flightNumber)
    }
    const saved =
      rawId === undefined
        ? createScheduledFlight(db, fields)
        : updateScheduledFlight(db, { ...fields, id: editable(rawId) })
    changed()
    return saved
  })
  ipc.handle(IpcChannels.scheduleDelete, (_, rawId: unknown) => {
    // A row whose flight has not arrived here may wait for ever, so it can still be deleted.
    deleteScheduledFlight(db, editable(rawId, ['fly-now', 'flight-not-synced']))
    changed()
  })
}
